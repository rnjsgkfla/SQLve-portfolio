"""Mock mode (QUERY_CHECK_MOCK=1): no model, no database. Same events and response shape as a real check, with a
fixed report that passes the real validation, so the backend can integrate first."""
import time

from query_check.core import report as reports

_ITEMS = ("table_schema", "estimated_plan", "measured_plan", "previous_queries", "operation_logs")
_QUERYID = "-3721938201744811020"
_ISSUED = {"q1": {"kind": "schema"}, "q2": {"kind": "plan_estimated"}, "q3": {"kind": "plan_measured"},
           "q4": {"kind": "previous_queries", "facts": {"queryids": ["5508101329116436170", _QUERYID]}},
           "q5": {"kind": "operation_logs", "facts": {"select_conflicts": 0, "other_waits": 0}}}
_SIGNALS = [{"node_id": 1, "node": "Sort", "relation": None, "code": "DISK_SORT"},
            {"node_id": 1, "node": "Sort", "relation": None, "code": "TEMP_IO"},
            {"node_id": 6, "node": "Seq Scan", "relation": "store_sales", "code": "SEQ_SCAN_LARGE"}]
# Data of the baseline results, consistent with SAMPLE, so the report's observations are filled as in a real check.
_DATA = {
    "q1": {"tables": [{"name": "store_sales", "estimated_rows": 2880404}, {"name": "date_dim", "estimated_rows": 73049}]},
    "q2": {"mode": "estimated", "signals": [s for s in _SIGNALS if s["code"] == "SEQ_SCAN_LARGE"]},
    "q3": {"mode": "measured", "execution_ms": 1820.4, "planning_ms": 3.17, "signals": _SIGNALS},
    "q4": {"same_statement": {"executions": [{"queryid": "5508101329116436170", "calls": 12, "mean_ms": 198.4}]},
           "related": {"matched": 3, "statements": [
               {"queryid": _QUERYID, "calls": 1204, "mean_ms": 96.1, "shared_tables": ["store_sales"], "writes": False},
               {"queryid": "880213547728812001", "calls": 310, "mean_ms": 4.2, "shared_tables": ["store_sales"],
                "writes": True}]}},
    "q5": {"locks": {"select_conflicts": [], "other_waits": [], "held_by_other_sessions": 2}},
}
SAMPLE = {
    "headline": "store_sales 전체 순차 스캔과 디스크 정렬이 병목이며, 같은 테이블을 쓰는 기존 집계 쿼리와 I/O를 두고 경합할 수 있다.",
    "operational_risk": {"status": "contention_candidate",
                         "reason": "같은 store_sales를 읽는 기존 집계 쿼리가 1,204회 실행됨. 현재 충돌 잠금은 없음",
                         "evidence": ["e3", "e4"]},
    "tuning_need": {"status": "review_needed", "reason": "연도 조건을 조인 전에 줄이도록 SQL을 바꾸면 읽는 행이 줄어든다",
                    "evidence": ["e1", "e2"]},
    "bottlenecks": [
        {"node_id": 6, "location": "Seq Scan on store_sales", "signal": "SEQ_SCAN_LARGE", "basis": "measured",
         "claim": "2,880,404행을 모두 읽음, 노드 자체 시간 1,063.1ms (전체의 58.4%)", "evidence": ["e2"]},
        {"node_id": 1, "location": "Sort", "signal": "DISK_SORT", "basis": "measured",
         "claim": "external merge 정렬, 임시 블록 5,787 기록", "evidence": ["e2"]}],
    "impact_on_existing": [
        {"queryid": "-3721938201744811020", "concern": "resource_contention",
         "claim": "같은 store_sales를 읽는 기존 집계 쿼리, calls 1,204, 평균 96.1ms", "evidence": ["e3"]}],
    "evidence": [
        {"id": "e1", "source": "schema", "ref": "q1", "claim": "store_sales 추정 2,880,404행, ss_sold_date_sk 인덱스 없음"},
        {"id": "e2", "source": "plan", "ref": "q3", "claim": "실행 1,820.4ms, Sort external merge Disk, Seq Scan on store_sales"},
        {"id": "e3", "source": "queries", "ref": "q4", "claim": "queryid -3721938201744811020 calls 1,204, mean 96.1ms"},
        {"id": "e4", "source": "logs", "ref": "q5", "claim": "store_sales에 ACCESS EXCLUSIVE 잠금 없음, 대기 세션 없음"}],
    "tuning_target": {"needed": True, "issue": "inefficient_sql", "tables": ["store_sales", "date_dim"],
                      "evidence": ["e1", "e2"], "reason": "연도 조건으로 날짜를 먼저 거른 뒤 집계하도록 SQL 변경 필요"},
    "suggested_actions": [{"kind": "index", "action": "store_sales (ss_sold_date_sk) 인덱스 검토", "risk": "medium",
                           "evidence": ["e1", "e3"]}],
    "unverified": ["운영 동시 부하에서의 실행 시간",
                   "operation_logs: 운영 로그는 목 모드에서 조회하지 않음"],
}


SAMPLE_WITHIN_TARGET = {
    **SAMPLE,
    "headline": "실측 1,820.4ms가 목표 이내이며, SELECT를 막는 잠금은 관측되지 않았다.",
    "tuning_need": {"status": "not_established", "reason": "목표 시간 안에 끝나 SQL 변경이 필요하다는 근거가 없다",
                    "evidence": []},
    "bottlenecks": [], "impact_on_existing": [],
    "operational_risk": {"status": "no_risk_observed", "reason": "store_sales에 ACCESS EXCLUSIVE 잠금과 대기 세션이 없다",
                         "evidence": ["e4"]},
    "tuning_target": {"needed": False, "issue": "none", "tables": [], "evidence": [], "reason": "목표 시간 이내"},
    "suggested_actions": [],
}


def run_mock(request, *, check_id, target_id, emit, cancelled, step_seconds=0.5, default_target_ms=1000):
    from query_check.input.sql import inspect_input
    from query_check.runner import Cancelled, build_result, latency_target
    context = inspect_input(request["sql"], request.get("parameters"))
    for item in _ITEMS:
        if cancelled():
            raise Cancelled()
        emit("tool_call", {"turn": 0, "tool": item, "summary": item})
        time.sleep(step_seconds)
        emit("tool_result", {"turn": 0, "ok": True, "tool": item})
    baseline = [(f"q{i}", item, {"status": "success", "kind": _ISSUED[f"q{i}"]["kind"], "source": "mock",
                                 "observed_at": "2026-11-24T00:00:00+00:00", "data": _DATA[f"q{i}"],
                                 "_facts": _ISSUED[f"q{i}"].get("facts", {})})
                for i, item in enumerate(_ITEMS, start=1)]
    latency = latency_target(request, default_target_ms)
    cost = reports.cost_verdict({eid: r for eid, _, r in baseline}, *latency)
    # The sample recommends a rewrite, which the real rules allow only while 1,820 ms exceeds the target; with a
    # looser target (the request's latency_target_ms) the same check has nothing to rewrite.
    judgement, problem = reports.validate(SAMPLE if cost["status"] == "measured_high" else SAMPLE_WITHIN_TARGET,
                                          _ISSUED, cost)
    assert problem is None, problem  # the samples must follow the real rules
    result = build_result(check_id=check_id, request=request, target=_MockTarget(target_id), context=context,
                          judgement=judgement, completeness="complete", baseline=baseline, results={},
                          observed_at="2026-11-24T00:00:00+00:00", latency=latency, model_name="mock")
    result["usage"].update(tool_calls=len(_ITEMS), agent_seconds=len(_ITEMS) * step_seconds)
    return result


class _MockTarget:
    def __init__(self, target_id):
        self.target_id = target_id
