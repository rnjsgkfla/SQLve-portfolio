"""Query Check output preserves three independent axes and source conclusion."""
from reporting.adapters.common import add_evidence, base, check_source, claim_id, finish, remap, trace
from rewrite.tools.sql import parameter_count, request_hash

ROUTES = {"rewrite_recommended": "tuning_agent", "ops_action": "ops_report",
          "no_issue": "closed", "needs_review": "human_review"}
INPUT_ID = "input"
OBSERVATIONS_ID = "observations"


def adapt(request):
    if request.entry.type != "query_check":
        raise ValueError("query check requires query_check entry")
    payload = request.payload
    raw = payload.get("dba_report")
    if not isinstance(raw, dict):
        raise ValueError("query check result requires dba_report")
    check_source(request, raw.get("target_id"))
    required = {"headline", "conclusion", "sql", "parameters", "query_cost", "operational_risk", "tuning_need"}
    if not required <= raw.keys() or raw["conclusion"] not in ROUTES:
        raise ValueError("incomplete query check diagnosis")
    data = base(request)
    prefix = f"qc:{request.source_id}"
    trace(data, "query_check", payload)
    data["correlation"]["query_check_id"] = request.source_id
    count = parameter_count(raw["sql"])
    parameters = raw["parameters"]
    complete = isinstance(parameters, dict) and all(str(i) in parameters for i in range(1, count + 1))
    if complete:
        data["correlation"]["request_hash"] = request_hash(request.entry.target_id, raw["sql"], parameters)
    mapping = {}
    collection = {item["id"]: item for item in raw.get("collection", [])}
    for item in raw.get("evidence", []):
        source = collection.get(item.get("ref"), {})
        mapping[item["id"]] = add_evidence(data, prefix, claim_id(item["id"], {INPUT_ID, OBSERVATIONS_ID}.__contains__),
            "diagnosis_claim", item,
            at=source.get("observed_at"), time_basis="tool_observation" if source.get("observed_at") else "unknown",
            source_ref=item.get("ref"))
    mapping[INPUT_ID] = add_evidence(data, prefix, INPUT_ID, "query_input",
        {"sql": raw["sql"], "parameters": parameters, "intent": raw.get("intent")})
    facts = add_evidence(data, prefix, OBSERVATIONS_ID, "query_check_observations",
        {k: raw.get(k) for k in ("observations", "plans", "collection", "measurement", "completeness")},
        at=raw.get("observed_at"), time_basis="report_observation", environment=request.entry.environment)
    incomplete = raw.get("completeness") not in {None, "complete"}
    data["conclusion"] = {"status": "partial" if incomplete else "ok", "headline": raw["headline"],
        "axes": remap({k: raw[k] for k in ("query_cost", "operational_risk", "tuning_need")}, mapping),
        "bottlenecks": remap(raw.get("bottlenecks", []), mapping)}
    data["entry"]["intent"] = raw.get("intent")
    data["subject"] = {"kind": "query", "queries": [{"sql": raw["sql"],
        "parameters": parameters if complete else None,
        "parameter_state": ("provided" if count else "not_required") if complete else "missing"}],
        "tables": [{"name": t.get("name") if isinstance(t, dict) else t, "source_relation": t,
                    "rows": None, "size_bytes": None, "observed_at": None,
                    "status": "not_collected"} for t in raw.get("tables", [])]}
    data["next_route"] = ROUTES[raw["conclusion"]]
    data["route_source"] = {"agent": "query_check", "value": raw["conclusion"], "reasons": raw.get("conclusion_reasons", [])}
    actions = [{**remap(a, mapping), "source": "query_check", "performed": False} for a in raw.get("suggested_actions", [])]
    data["ops_actions"] = {"status": "ok" if actions else "not_applicable", "items": actions}
    data["rewrite"] = {"status": "not_collected" if data["next_route"] == "tuning_agent" else "not_applicable"}
    if "impact_on_existing" in raw:
        data["impact"] = {"status": "partial", "reason": "Only upstream observations; before/after plan comparison not collected.",
            "affected_queries": remap(raw["impact_on_existing"], mapping)}
    observations = raw.get("observations", {})
    if observations.get("execution_ms") is not None or observations.get("execution_ms_at_least") is not None:
        data["performance"] = {"status": "partial", "reason": "Original-only observation; not a candidate comparison.",
            "evidence_refs": [facts], "original_observation": observations}
    data["rule_advisories"] = [{"signal": signal, "evidence_refs": [facts]} for signal in observations.get("signals", [])]
    data["unverified"] = [{"source": "query_check", "message": message} for message in raw.get("unverified", [])]
    data["dependency_errors"] = [{"dependency": item.get("item", "collection"), "message": item.get("error") or item["status"],
        "kind": "unavailable"} for item in raw.get("collection", []) if item.get("status") in {"error", "not_run"}]
    return finish(data, payload, prefix)
