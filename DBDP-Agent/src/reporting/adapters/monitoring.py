"""Monitoring output to common report; tool facts stay separate from claims."""
import re

from monitoring_agent.core.report import validate_submission
from monitoring_agent.core.evidence import tool_metadata
from reporting.adapters.common import add_evidence, base, check_source, claim_id, finish, remap, trace

ALERT_ID = "alert"
TOOL_ID = "tool/{}"
_TOOL_ID = re.compile(r"tool/\d+")
# Shown to the DBA as-is under 미확인, so these stay in Korean.
NO_TOOLS = "도구 결과 원본과 관측 시각이 제공되지 않았습니다."
CLAIMS_ONLY = ("근거 문장은 에이전트가 도구 결과를 요약한 것입니다. "
               "원래 값은 보고서에 담지 않았고, 진단 내용을 따로 검증하지 않았습니다.")
INCOMPLETE = {"turn_limit": "진단이 최대 턴 수에 도달해 중간에 마무리되었습니다.",
              "db_unreachable": "진단 중 대상 DB에 연결하지 못했습니다."}


def _reserved(evidence_id):
    """This adapter's own evidence names; a model claim with one of these goes under claim/."""
    return evidence_id == ALERT_ID or _TOOL_ID.fullmatch(evidence_id) is not None


def adapt(request):
    if request.entry.type != "incident":
        raise ValueError("monitoring reports require incident entry")
    check_source(request)
    # Sanitize legacy snapshots before finish() preserves source_response too.
    payload = dict(request.payload)
    if "tool_evidence" in payload:
        payload["tool_evidence"] = [tool_metadata(item) for item in payload["tool_evidence"]]
    raw = payload.get("report")
    clean, error = validate_submission(raw)
    if error:
        raise ValueError(f"invalid monitoring report: {error}")
    route = payload.get("route")
    from monitoring_agent.core.report import route as expected_route
    if route != expected_route(clean):
        raise ValueError("monitoring route disagrees with source diagnosis")
    data = base(request)
    data["correlation"]["diagnosis_id"] = request.source_id
    trace(data, "monitoring", payload)
    prefix = f"mon:{request.source_id}"
    mapping = {}
    tools = {}
    for item in payload.get("tool_evidence", []):
        if item["id"] in tools:
            raise ValueError("duplicate monitoring tool evidence id")
        tools[item["id"]] = item
    tool_refs = {}
    for index, tool in enumerate(tools.values()):
        tool_refs[tool["id"]] = add_evidence(data, prefix, TOOL_ID.format(index), "tool_result", tool,
            at=tool.get("observed_at"), time_basis="tool_observation", source_ref=tool["id"],
            environment=request.entry.environment)
    for item in raw["evidence"]:
        tool = tools.get(item.get("ref"))
        claim = {"claim": item, "evidence_refs": [tool_refs[tool["id"]]]} if tool else {"claim": item, "tool_result": None}
        mapping[item["id"]] = add_evidence(data, prefix, claim_id(item["id"], _reserved), "diagnosis_claim",
            claim, at=(tool or {}).get("observed_at"),
            time_basis="tool_observation" if tool else "unknown", source_ref=item.get("ref"),
            environment=request.entry.environment if tool else "unknown")
    if request.entry.alert:
        mapping[ALERT_ID] = add_evidence(data, prefix, ALERT_ID, "input_alert", request.entry.alert)
    completeness = raw.get("completeness", "complete")
    data["conclusion"] = {"status": "ok" if completeness == "complete" else "partial",
        "reason": None if completeness == "complete" else completeness,
        "headline": raw["headline"], "problem_class": raw["problem_class"], "location": raw["location"],
        "primary_cause": raw["primary_cause"], "causal_chain": remap(raw["causal_chain"], mapping),
        "alternatives": raw.get("alternatives", [])}
    tuning = raw["tuning_target"]
    queries = [{"queryid": qid, "sql": tuning.get("query_text") or None,
                "parameters": None, "parameter_state": "missing"} for qid in tuning.get("queryids", [])]
    data["subject"] = {"kind": "query" if queries else "tables" if tuning.get("tables") else "phenomenon",
        "queries": queries, "tables": [{"name": t, "status": "not_collected",
        "rows": None, "size_bytes": None, "observed_at": None} for t in tuning.get("tables", [])],
        "phenomenon": None if queries else raw["headline"]}
    data["next_route"] = route
    data["route_source"] = {"agent": "monitoring", "value": route}
    actions = [{**action, "source": "monitoring", "performed": False} for action in raw.get("suggested_actions", [])]
    data["ops_actions"] = {"status": "ok" if actions else "not_applicable", "items": actions}
    data["rewrite"] = {"status": "not_collected" if route == "tuning_agent" else "not_applicable"}
    data["unverified"] = [{"source": "monitoring", "message": message} for message in raw.get("unverified", [])]
    if not tools:
        data["unverified"].append({"source": "monitoring", "message": NO_TOOLS})
    else:
        data["unverified"].append({"source": "monitoring", "message": CLAIMS_ONLY})
    if completeness != "complete":
        message = INCOMPLETE.get(completeness, f"진단이 끝까지 진행되지 않았습니다 ({completeness}).")
        data["unverified"].append({"source": "monitoring", "message": message})
    if tools:
        # Store each tool once; source_response points to the canonical evidence.
        payload.pop("tool_evidence")
        payload["tool_evidence_refs"] = list(tool_refs.values())
    return finish(data, payload, prefix)
