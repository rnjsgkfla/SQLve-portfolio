"""Query check report: submit tool schema, validation, the DBA report's conclusion (fixed rules) and the request
to the rewrite agent. A DBA report is always produced; the rewrite request only for rewrite_recommended.

Three axes (issue #3): query_cost is decided by code (cost_verdict: measured time, or a measurement timeout, against
the latency target); operational_risk and tuning_need are judged by the model, plus where the bottleneck is
(bottlenecks[]). Estimates and measurements are kept apart: measured_high and a measured bottleneck must cite an
actual execution (plan_measured), never planner costs. Every citation must resolve to a successful tool result of
this check, or to "input" (the developer's own SQL and intent).
"""
import copy

from monitoring_agent.core.report import RISK_LEVELS, TUNING_ISSUES

STATUSES = {
    "query_cost": ("potentially_high", "measured_high", "no_high_cost_observed", "unknown"),
    "operational_risk": ("conflict_observed", "contention_candidate", "no_risk_observed", "unknown"),
    "tuning_need": ("review_needed", "not_established", "deferred"),
}
NO_EVIDENCE_NEEDED = {"unknown", "deferred", "not_established"}
BASES = ("measured", "estimated", "observed")
EVIDENCE_SOURCES = ("plan", "schema", "queries", "logs", "metrics", "history", "input")
IMPACT_CONCERNS = ("lock_wait", "resource_contention", "plan_change", "none")
ACTION_KINDS = ("index", "statistics", "configuration", "schedule", "investigation", "other")
INPUT_REF = "input"
MAX_IMPACTS = 5  # existing statements named in a DBA report
# Which tool results each evidence source may cite (metrics come inside previous_queries and operation_logs).
SOURCE_KINDS = {"plan": {"plan_estimated", "plan_measured"}, "schema": {"schema"}, "queries": {"previous_queries"},
                "logs": {"operation_logs"}, "metrics": {"previous_queries", "operation_logs"},
                "history": {"query_history", "table_history"}}
HISTORY_RESULT_KINDS = SOURCE_KINDS["history"]


def _string(description):
    return {"type": "string", "description": description}


def _enum(values, description):
    return {"type": "string", "enum": list(values), "description": description}


def _ids(description="Evidence id from the evidence list."):
    return {"type": "array", "items": _string(description)}


def _axis(name, description):
    return {"type": "object", "required": ["status", "reason", "evidence"], "description": description,
            "properties": {"status": _enum(STATUSES[name], "Judgement on this axis."),
                           "reason": _string("Why, with values as returned."), "evidence": _ids()}}


SUBMIT_TOOL = {"type": "function", "function": {
    "name": "submit",
    "description": "Submit the query check report. This is an assessment only: nothing was changed.",
    "parameters": {"type": "object", "required": ["report"], "properties": {"report": {
        "type": "object",
        "required": ["headline", "operational_risk", "tuning_need", "bottlenecks",
                     "impact_on_existing", "evidence", "tuning_target", "suggested_actions", "unverified"],
        "properties": {
            "headline": _string("One plain sentence: where the SQL bottlenecks (or that no bottleneck was seen) and why."),
            "operational_risk": _axis("operational_risk", "Risk in the current operational state: conflicting "
                                      "locks observed, or contention with existing statements on the same tables."),
            "tuning_need": _axis("tuning_need", "review_needed only when rewriting this SQL is the remedy; "
                                                "deferred when the evidence is insufficient to decide."),
            "bottlenecks": {"type": "array", "description": "Where the cost is. Required when the given query_cost is "
                            "potentially_high or measured_high.", "items": {
                "type": "object", "required": ["location", "signal", "basis", "claim", "evidence"], "properties": {
                    "node_id": {"type": ["integer", "null"], "description": "Plan node id; null for the whole SQL."},
                    "location": _string("Plan node and table, e.g. 'Seq Scan on store_sales'."),
                    "signal": _string("Signal code from the plan (e.g. SEQ_SCAN_LARGE) or a short code of yours."),
                    "basis": _enum(BASES, "measured: actual execution; estimated: planner estimates; observed: "
                                          "statistics, logs or activity of the live database."),
                    "claim": _string("What the evidence shows, with values exactly as returned."),
                    "evidence": _ids()}}},
            "impact_on_existing": {"type": "array", "description": "Effect on the existing statements that use the "
                                   f"same tables, at most {MAX_IMPACTS}, the most relevant first; empty when none were "
                                   "found.", "items": {
                "type": "object", "required": ["queryid", "concern", "claim", "evidence"], "properties": {
                    "queryid": _string("pg_stat_statements queryid of the existing statement."),
                    "concern": _enum(IMPACT_CONCERNS, "lock_wait, resource_contention, plan_change (e.g. after a "
                                                      "suggested index) or none."),
                    "claim": _string("Why, with observed values."), "evidence": _ids()}}},
            "evidence": {"type": "array", "items": {
                "type": "object", "required": ["id", "source", "ref", "claim"], "properties": {
                    "id": _string("Short id used by the other fields, e.g. e1."),
                    "source": _enum([s for s in EVIDENCE_SOURCES if s != "history"],
                                    "Kind of result; input for the developer's own SQL or intent."),
                    "ref": _string("Evidence id of the tool result (from 'Evidence <id>:'), or 'input'."),
                    "claim": _string("What that result showed, with values exactly as returned.")}}},
            "tuning_target": {"type": "object", "required": ["needed", "issue", "tables", "evidence", "reason"],
                              "properties": {
                "needed": {"type": "boolean", "description": "True exactly when tuning_need is review_needed."},
                "issue": _enum((*TUNING_ISSUES, "none"), "Why the SQL is inefficient; none when not needed."),
                "tables": _ids("Table involved."),
                "evidence": _ids("Evidence id showing the inefficiency."),
                "reason": _string("Why rewriting is or is not the remedy.")}},
            "suggested_actions": {"type": "array", "description": "Non-rewrite remedies for the DBA (proposals only).",
                                  "items": {"type": "object", "required": ["kind", "action", "risk", "evidence"],
                                            "properties": {
                "kind": _enum(ACTION_KINDS, "Kind of action."),
                "action": _string("A proposed action (not performed)."),
                "risk": _enum(RISK_LEVELS, "Operational risk of the action."),
                "evidence": _ids()}}},
            "unverified": {"type": "array", "items": _string("Something relevant you could not check.")},
        }}}}}}


def submit_tool(history=False):
    """The submit tool offered to the model. Without the history tools it is SUBMIT_TOOL as measured (no history
    source, #71 review); with them the evidence sources include history."""
    if not history:
        return SUBMIT_TOOL
    tool = copy.deepcopy(SUBMIT_TOOL)
    report = tool["function"]["parameters"]["properties"]["report"]
    evidence = report["properties"]["evidence"]["items"]["properties"]
    evidence["source"]["enum"] = list(EVIDENCE_SOURCES)
    return tool


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _strings(value):
    return isinstance(value, list) and all(isinstance(item, str) for item in value)


def validate(raw, issued, cost):
    """(clean_report, None) or (None, reason shown to the model).

    issued: evidence id -> {"kind", "facts"} of the successful tool results the model has seen.
    cost: the code's query_cost (cost_verdict); the model does not judge it, its other answers must agree with it.
    """
    if not isinstance(raw, dict):
        return None, "report must be an object"
    if not _text(raw.get("headline")):
        return None, "headline must be a non-empty sentence"

    evidence = raw.get("evidence")
    if not isinstance(evidence, list) or not all(
            isinstance(e, dict) and _text(e.get("id")) and _text(e.get("ref")) and _text(e.get("claim"))
            and e.get("source") in EVIDENCE_SOURCES for e in evidence):
        return None, f"each evidence item needs id, ref, claim and a source in {', '.join(EVIDENCE_SOURCES)}"
    by_id = {}
    for e in evidence:
        if e["id"] in by_id:
            return None, f"evidence id {e['id']} is used more than once; give each evidence item its own id"
        if (e["source"] == "input") != (e["ref"] == INPUT_REF):
            return None, f"evidence {e['id']}: use ref '{INPUT_REF}' exactly when the source is input"
        if e["ref"] != INPUT_REF and e["ref"] not in issued:
            return None, (f"evidence {e['id']} has ref {e['ref'][:80]}, which is not a successful tool result of this "
                          "check; copy the id after 'Evidence' of a result whose status is success")
        if e["ref"] != INPUT_REF and issued[e["ref"]]["kind"] not in SOURCE_KINDS[e["source"]]:
            return None, (f"evidence {e['id']} has source {e['source']} but {e['ref']} is a {issued[e['ref']]['kind']} "
                          "result; use the source of the result it cites")
        by_id[e["id"]] = e

    def kinds(ids):
        return {issued[by_id[i]["ref"]]["kind"] for i in ids if by_id[i]["ref"] in issued}

    def cites(ids, where, required=True):
        if not _strings(ids):
            return f"{where} must be a list of evidence ids"
        if required and not ids:
            return f"{where} must cite at least one evidence id"
        unknown = [i for i in ids if i not in by_id]
        return f"{where} cites {unknown[0][:80]}, which is not an id in the evidence list" if unknown else None

    axes = {}
    high_cost = cost["status"] in ("potentially_high", "measured_high")
    for name in ("operational_risk", "tuning_need"):
        allowed = STATUSES[name]
        axis = raw.get(name)
        if not isinstance(axis, dict) or axis.get("status") not in allowed or not _text(axis.get("reason")):
            return None, f"{name} needs a reason and a status in {', '.join(allowed)}"
        problem = cites(axis.get("evidence") or [], name, required=axis["status"] not in NO_EVIDENCE_NEEDED)
        if problem:
            return None, problem
        axes[name] = {"status": axis["status"], "reason": axis["reason"].strip(), "evidence": list(axis.get("evidence") or [])}
    if axes["operational_risk"]["status"] == "conflict_observed" and not any(
            issued[by_id[i]["ref"]].get("facts", {}).get("select_conflicts")
            for i in axes["operational_risk"]["evidence"] if by_id[i]["ref"] in issued):
        return None, ("operational_risk conflict_observed must cite operation logs that show an ACCESS EXCLUSIVE lock "
                      "(held or awaited) on a table of the SQL; other waits do not block a plain SELECT, use "
                      "contention_candidate for a possible contention")
    if axes["operational_risk"]["status"] == "no_risk_observed" and kinds(
            axes["operational_risk"]["evidence"]) & HISTORY_RESULT_KINDS:
        # 12/04 decision (#71): no recorded lock wait is not "no risk"; a slow statement is a risk without any lock.
        return None, ("operational_risk no_risk_observed must not cite collected history: no recorded lock wait is "
                      "not evidence of no risk; cite current operation logs, or use unknown")

    bottlenecks = raw.get("bottlenecks")
    if not isinstance(bottlenecks, list):
        return None, "bottlenecks must be a list"
    for n, b in enumerate(bottlenecks, start=1):
        if not (isinstance(b, dict) and _text(b.get("location")) and _text(b.get("signal")) and _text(b.get("claim"))
                and b.get("basis") in BASES):
            return None, f"bottleneck {n} needs location, signal, claim and a basis in {', '.join(BASES)}"
        if b.get("node_id") is not None and (isinstance(b["node_id"], bool) or not isinstance(b["node_id"], int)):
            return None, f"bottleneck {n}: node_id must be an integer or null"
        problem = cites(b.get("evidence"), f"bottleneck {n}")
        if problem:
            return None, problem
        if b["basis"] == "measured" and "plan_measured" not in kinds(b["evidence"]):
            return None, (f"bottleneck {n} is basis measured but cites no measured plan; planner estimates are "
                          "basis estimated")
    if high_cost and not bottlenecks:
        return None, f"query_cost is {cost['status']} (decided by code): name at least one bottleneck (where the cost is)"

    impacts = raw.get("impact_on_existing")
    if not isinstance(impacts, list):
        return None, "impact_on_existing must be a list"
    observed_queryids = {q for item in issued.values() for q in item.get("facts", {}).get("queryids", [])}
    if len(impacts) > MAX_IMPACTS:
        return None, (f"impact_on_existing names {len(impacts)} statements; keep the {MAX_IMPACTS} most relevant "
                      "(a DBA report names a few, ranked)")
    for n, item in enumerate(impacts, start=1):
        if not (isinstance(item, dict) and _text(item.get("queryid")) and _text(item.get("claim"))
                and item.get("concern") in IMPACT_CONCERNS):
            return None, f"impact {n} needs queryid, claim and a concern in {', '.join(IMPACT_CONCERNS)}"
        problem = cites(item.get("evidence"), f"impact {n}")
        if problem:
            return None, problem
        if item["queryid"].strip() not in observed_queryids:
            return None, (f"impact {n}: queryid {item['queryid'][:40]} was not returned by get_previous_queries or the "
                          "history tools in this check; name only statements you were shown")

    tuning = raw.get("tuning_target")
    if not isinstance(tuning, dict) or not isinstance(tuning.get("needed"), bool):
        return None, "tuning_target.needed must be true or false"
    if tuning["needed"] != (axes["tuning_need"]["status"] == "review_needed"):
        return None, "tuning_target.needed must be true exactly when tuning_need is review_needed"
    if not _strings(tuning.get("tables") or []):
        return None, "tuning_target.tables must be a list of strings"
    issue = None if tuning.get("issue") in (None, "none") else tuning.get("issue")
    if tuning["needed"]:
        if not high_cost:
            return None, (f"tuning_need review_needed requires a high query_cost, but the code's query_cost is "
                          f"{cost['status']} ({cost['reason']})")
        if issue not in TUNING_ISSUES:
            return None, f"when tuning is needed, tuning_target.issue must be one of {', '.join(TUNING_ISSUES)}"
        problem = cites(tuning.get("evidence"), "tuning_target.evidence")
        if problem:
            return None, problem

    actions = raw.get("suggested_actions")
    if not isinstance(actions, list):
        return None, "suggested_actions must be a list"
    for n, a in enumerate(actions, start=1):
        if not (isinstance(a, dict) and _text(a.get("action")) and a.get("kind") in ACTION_KINDS):
            return None, f"suggested action {n} needs an action text and a kind in {', '.join(ACTION_KINDS)}"
        problem = cites(a.get("evidence") or [], f"suggested action {n}", required=False)
        if problem:
            return None, problem
    unverified = raw.get("unverified") or []
    if not _strings(unverified):
        return None, "unverified must be a list of strings"

    return {
        "headline": raw["headline"].strip(),
        **axes,
        "bottlenecks": [{"node_id": b.get("node_id"), "location": b["location"].strip(), "signal": b["signal"].strip(),
                         "basis": b["basis"], "claim": b["claim"].strip(), "evidence": list(b["evidence"])}
                        for b in bottlenecks],
        "impact_on_existing": [{"queryid": i["queryid"].strip(), "concern": i["concern"], "claim": i["claim"].strip(),
                                "evidence": list(i["evidence"])} for i in impacts],
        "evidence": [{"id": e["id"], "source": e["source"], "ref": e["ref"], "claim": e["claim"].strip()}
                     for e in evidence],
        "tuning_target": {"needed": tuning["needed"], "issue": issue if tuning["needed"] else None,
                          "tables": [t.strip() for t in tuning.get("tables") or [] if t.strip()],
                          "evidence": list(tuning.get("evidence") or []) if tuning["needed"] else [],
                          "reason": tuning.get("reason").strip() if _text(tuning.get("reason")) else ""},
        "suggested_actions": [{"kind": a["kind"], "action": a["action"].strip(),
                               "risk": a.get("risk") if a.get("risk") in RISK_LEVELS else "medium",
                               "evidence": list(a.get("evidence") or []), "performed": False} for a in actions],
        "unverified": [u.strip() for u in unverified if u.strip()],
    }, None


def fallback_report(reason):
    """When the model never produced a valid report: everything unknown, routed to human review."""
    return {
        "headline": "판단에 필요한 근거 기반 보고서를 만들지 못했습니다.",
        "operational_risk": {"status": "unknown", "reason": reason, "evidence": []},
        "tuning_need": {"status": "deferred", "reason": reason, "evidence": []},
        "bottlenecks": [], "impact_on_existing": [], "evidence": [],
        "tuning_target": {"needed": False, "issue": None, "tables": [], "evidence": [], "reason": reason},
        "suggested_actions": [], "unverified": [reason],
    }


# ---- query_cost: decided by code ---------------------------------------------------------------------
DEFAULT_LATENCY_TARGET_MS = 1000  # same as the backend's serviceProfile.slaMs default
BORDERLINE = 0.2                  # measured time within 20% of the target: one run, so repeat before trusting it


def cost_verdict(results, target_ms, target_source):
    """query_cost from what was measured (results: evidence id -> provider result), never from the model.

    measured time > target, or a measurement that hit its time limit -> measured_high; measured time <= target ->
    no_high_cost_observed; no measurement -> potentially_high when the estimated plan scans a large table (the only
    estimate that hints at time), otherwise unknown. Planner costs are never compared with milliseconds.
    """
    basis = {"latency_target_ms": target_ms, "target_source": target_source}

    def done(status, reason, refs=(), **extra):
        return {"status": status, "reason": reason, "refs": list(refs), "basis": {**basis, **extra}}

    measured = [(eid, r) for eid, r in results.items()
                if r.get("status") == "success" and r.get("kind") == "plan_measured" and not r.get("reused_from")]
    if measured:
        eid, r = measured[0]
        data = r.get("data") or {}
        if data.get("timed_out"):
            limit = data.get("execution_ms_at_least")
            if not isinstance(limit, (int, float)) or limit < target_ms:
                # Stopped before the target: whether the target is exceeded is not known.
                return done("unknown", f"실측 제한 시간 {limit}ms가 목표 {target_ms}ms보다 짧아 목표 초과 여부를 "
                                       "판단할 수 없음", [eid], measured_ms=None, timed_out=True,
                            execution_ms_at_least=limit)
            return done("measured_high", f"스테이징 실측이 제한 시간 {limit}ms 안에 끝나지 않음 (목표 {target_ms}ms)",
                        [eid], measured_ms=None, timed_out=True, execution_ms_at_least=limit)
        ms = data.get("execution_ms")
        if isinstance(ms, (int, float)):
            borderline = abs(ms - target_ms) <= BORDERLINE * target_ms
            if ms > target_ms:
                return done("measured_high", f"스테이징 실측 {ms}ms가 목표 {target_ms}ms를 넘음", [eid],
                            measured_ms=ms, timed_out=False, borderline=borderline)
            return done("no_high_cost_observed", f"스테이징 실측 {ms}ms가 목표 {target_ms}ms 이내", [eid],
                        measured_ms=ms, timed_out=False, borderline=borderline)
    estimated = [(eid, r) for eid, r in results.items()
                 if r.get("status") == "success" and r.get("kind") == "plan_estimated"]
    if estimated:
        eid, r = estimated[0]
        if any(s.get("code") == "SEQ_SCAN_LARGE" for s in (r.get("data") or {}).get("signals", [])):
            return done("potentially_high", "실측이 없어 시간은 모름. 예상 계획에 대량 순차 스캔(SEQ_SCAN_LARGE)이 있음",
                        [eid], measured_ms=None)
        return done("unknown", "실측이 없어 시간을 판단할 수 없음 (예상 계획의 cost는 시간이 아님)", [eid],
                    measured_ms=None)
    return done("unknown", "실행계획을 얻지 못해 비용을 판단할 수 없음", measured_ms=None)


# ---- DBA report: conclusion (fixed rules, no LLM) -------------------------------------------------------
CONCLUSIONS = ("rewrite_recommended", "ops_action", "no_issue", "needs_review")
# completeness values meaning the check could not observe or judge enough
INCOMPLETE = ("db_unreachable", "target_unreachable", "model_error", "invalid_report", "internal_error")


def lock_conflicts(results):
    """ACCESS EXCLUSIVE locks (held or awaited) on the SQL's tables, as observed by code in any operation_logs result."""
    return max([(r.get("_facts") or {}).get("select_conflicts") or 0 for r in results
                if r.get("status") == "success" and r.get("kind") == "operation_logs"], default=0)


def conclude(report, completeness, results, parameters_complete=True):
    """(conclusion, reasons) of the DBA report, by fixed rules. results: every provider result of the check.
    parameters_complete: the SQL has no $n, or every $n has a value (the rewrite agent needs them all).

    1. a lock that blocks a plain SELECT, observed by code -> ops_action (while ACCESS EXCLUSIVE is held or awaited
       the plan itself cannot be read, so this comes before the evidence check)
    2. missing evidence: the check broke off, no estimated plan from any call, or the cost unknown -> needs_review
       (a failed or missing observation means "not verified", never "no problem")
    3. rewrite needed, cost high, all parameter values given -> rewrite_recommended (the only case with a request)
    4. rewrite needed, cost high, $n without values -> needs_review (check again with the values)
    5. cost high, whatever the model said about a rewrite (also deferred) -> ops_action
    6. cost within the target and the locks observed without a conflict -> no_issue (suggested actions stay as
       advice); the locks not observed -> needs_review
    """
    conflicts = lock_conflicts(results)
    gaps = []
    if completeness in INCOMPLETE:
        gaps.append(f"점검이 끝까지 진행되지 않음 ({completeness})")
    if not any(r.get("status") == "success" and r.get("kind") == "plan_estimated" for r in results):
        gaps.append("예상 실행계획을 얻지 못함")
    if report["query_cost"]["status"] == "unknown":
        gaps.append("쿼리 비용을 판단하지 못함")
    if conflicts:
        return "ops_action", ([f"이 SQL의 테이블에 SELECT를 막는 ACCESS EXCLUSIVE 잠금 {conflicts}건 관측 (잡힌 것 또는 "
                               "대기 중)"] + [f"확인하지 못한 것: {g}" for g in gaps])
    if gaps:
        return "needs_review", gaps
    cost = report["query_cost"]
    high = cost["status"] in ("potentially_high", "measured_high")
    if high and report["tuning_target"]["needed"]:
        if not parameters_complete:
            return "needs_review", [f"SQL 변경이 해결책으로 판단됐지만 $n 값이 없어 rewrite 요청을 보낼 수 없음 "
                                    f"(값을 넣고 다시 점검): {cost['reason']}"]
        return "rewrite_recommended", [f"SQL 변경이 해결책으로 판단됨 (issue: {report['tuning_target']['issue']}): "
                                       f"{cost['reason']}"]
    if high:
        reasons = [cost["reason"]]
        if report["tuning_need"]["status"] == "deferred":
            reasons.append("SQL 재작성이 해결책인지는 판단 보류 (DBA 판단 필요)")
        if report["suggested_actions"]:
            reasons.append(f"제안 조치 {len(report['suggested_actions'])}건")
        return "ops_action", reasons
    if not any(r.get("status") == "success" and r.get("kind") == "operation_logs"
               and (r.get("_facts") or {}).get("blocking_observed") for r in results):
        return "needs_review", [cost["reason"], "잠금 상태를 확인하지 못해 충돌이 없다고 말할 수 없음"]
    reasons = [cost["reason"], "SELECT를 막는 잠금이 관측되지 않음"]
    if report["suggested_actions"]:
        reasons.append(f"제안 조치 {len(report['suggested_actions'])}건은 참고 사항")
    return "no_issue", reasons


def observations(results):
    """Facts computed by code from the baseline, independent of the model: shown in every DBA report, also when
    the model failed. results: baseline label -> provider result."""
    def ok(label):
        r = results.get(label) or {}
        return r if r.get("status") == "success" else None

    plan = ok("measured_plan") or ok("estimated_plan")
    queries, ops = ok("previous_queries"), ok("operation_logs")
    related = (queries or {}).get("data", {}).get("related", {})
    same = (queries or {}).get("data", {}).get("same_statement", {}).get("executions", [])
    facts = (ops or {}).get("_facts") or {}
    return {
        "plan_basis": None if plan is None else ("measured" if plan["kind"] == "plan_measured" else "estimated"),
        "execution_ms": (plan or {}).get("data", {}).get("execution_ms"),
        "measurement_timed_out": bool((plan or {}).get("data", {}).get("timed_out")),
        "execution_ms_at_least": (plan or {}).get("data", {}).get("execution_ms_at_least"),
        "signals": (plan or {}).get("data", {}).get("signals", []),
        "same_statement_entries": len(same) if queries else None,
        "same_statement_calls": sum(e.get("calls") or 0 for e in same) if queries else None,
        "related_statements": related.get("matched") if queries else None,
        "related_writing_statements": sum(1 for r in related.get("statements", []) if r.get("writes")) if queries else None,
        "select_lock_conflicts": facts.get("select_conflicts") if ops else None,
        "other_lock_waits": facts.get("other_waits") if ops else None,
    }


def backend_measurement(request):
    """The backend's measured execution time for this check, {"execution_ms", "measured_at"} or None: the request's
    backend_measurement, else the measured time of the backend's plans (#120; they carry no time of measurement)."""
    measurement = request.get("backend_measurement")
    if measurement and measurement.get("execution_ms") is not None:
        at = measurement.get("measured_at")
        return {"execution_ms": float(measurement["execution_ms"]),
                "measured_at": at.isoformat() if hasattr(at, "isoformat") else at}
    ms = ((((request.get("plans") or {}).get("measured") or {}).get("summary") or {}).get("executionTimeMs"))
    return {"execution_ms": float(ms), "measured_at": None} if isinstance(ms, (int, float)) else None


def apply_backend_measurement(dba_report, measurement):
    """Show the backend's measured execution time in the report, in place (issue #57): the analysis screen shows the
    backend's EXPLAIN ANALYZE and the report showed the agent's own run of the same SQL, two different numbers.
    measurement: backend_measurement(request), or None (nothing changes).

    - observations.execution_ms, the shown time, is always the backend's (the agent's in agent_execution_ms).
    - query_cost.basis is the grade's evidence: its measured_ms becomes the backend's only when the agent measured a
      time too (agent_measured_ms keeps it). When the agent has no time (timed out, not staging, no parameter values)
      the basis stays as the agent left it, so a timeout is not shown beside a backend time in one object.
    The cost grade, the conclusion and the bottleneck node times stay the agent's (MCP) measurement."""
    if not measurement:
        return
    ms, at = measurement["execution_ms"], measurement.get("measured_at")
    observations = dba_report["observations"]
    observations["agent_execution_ms"] = observations.get("execution_ms")
    observations["execution_ms"], observations["execution_ms_source"] = ms, "backend"
    if at:
        observations["execution_ms_measured_at"] = at
    basis = dba_report["query_cost"].get("basis") or {}
    if isinstance(basis.get("measured_ms"), (int, float)):
        basis["agent_measured_ms"] = basis["measured_ms"]
        basis["measured_ms"], basis["measured_by"] = ms, "backend"
        if at:
            basis["measured_at"] = at


def rewrite_request(check_id, target_id, observed_at, context, dba_report):
    """Input of the rewrite agent (POST /v1/rewrites, reports[]; its contract is docs/rewrite.md section 3 on the branch
    feat/8-rewrite-agent, not yet in dev), only for
    rewrite_recommended. The report is the DBA report without the raw plans (summaries are kept)."""
    report = {**dba_report, "plans": {k: {"summary": v["summary"]} for k, v in dba_report.get("plans", {}).items()}}
    return {"source": "query_check", "report_id": check_id, "target_id": target_id, "observed_at": observed_at,
            "sql": context["sql"], "parameters": context["parameters"], "report": report}
