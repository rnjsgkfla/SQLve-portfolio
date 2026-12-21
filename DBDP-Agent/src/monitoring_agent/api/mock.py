"""Mock diagnosis (MONITORING_AGENT_MOCK=1): no model, no database. Emits the same events and returns a fixed v2 report
(spec 4.2 example) so the backend can integrate before a target database is available."""
import time

from monitoring_agent.core import report as reports

SAMPLE_REPORT = {
    "headline": "주문 쓰기 지연은 checkout_session_state 행 락 대기 때문이며, 락을 쥔 문장이 오래된 통계로 잘못된 계획을 써서 오래 실행됐다.",
    "problem_class": "query",
    "location": "in_db",
    "primary_cause": {
        "statement": "checkout_order_event 통계가 오래되어 행 수를 1,203으로 과소 추정(실제 1,200,300)했고, 이 계획을 쓴 문장이 락을 쥔 채 오래 실행됐다.",
        "entity": "public.checkout_order_event (customer_id 42)",
        "confidence": "medium",
        "confidence_basis": "추정·실제 행 수 차이와 ANALYZE 이후 150만 건 변경은 직접 관측했다. 계획이 실행 시간에 기여한 정도는 측정하지 않았다.",
    },
    "causal_chain": [
        {"order": 1, "step": "checkout_order_event 통계가 오래됨 (ANALYZE 이후 150만 건 변경)", "entity": "", "evidence": ["e4"]},
        {"order": 2, "step": "order-api 문장(PID 199)이 큰 집계를 실행하며 행 락을 오래 보유", "entity": "", "evidence": ["e2", "e3"]},
        {"order": 3, "step": "worker 3개가 session_id=1 행 락을 대기", "entity": "", "evidence": ["e1"]},
        {"order": 4, "step": "쓰기 타임아웃, p95 SLO 초과 (경보 증상)", "entity": "", "evidence": ["alert"]},
    ],
    "evidence": [
        {"id": "e1", "source": "sql", "ref": "mock-call-2", "claim": "02:34:52 PID 379가 PID 199의 트랜잭션을, PID 380·381이 PID 379를 대기"},
        {"id": "e2", "source": "sql", "ref": "mock-call-3", "claim": "해당 문장 12회 실행, 평균 658ms, 최대 2,888ms, 임시 블록 50,592 기록"},
        {"id": "e3", "source": "sql", "ref": "mock-call-4", "claim": "EXPLAIN 추정 1,203행, 별도 count 결과 1,200,300행"},
        {"id": "e4", "source": "sql", "ref": "mock-call-7", "claim": "n_mod_since_analyze 1,500,000, last_analyze 02:34:39"},
    ],
    "alternatives": [{"hypothesis": "설계상 핫 로우 경합", "status": "less_likely", "reason": "락을 쥔 문장 자체가 비정상적으로 오래 실행됨"}],
    "unverified": ["경보의 p95 수치는 직접 측정하지 않음", "임시 파일 spill이 실행 시간에 기여한 정도"],
    "tuning_target": {
        "needed": True, "queryids": ["6292698809027133901"],
        "query_text": "UPDATE checkout_session_state ... WITH candidate_events AS MATERIALIZED (...)",
        "issue": "stale_statistics", "tables": ["public.checkout_order_event"], "evidence": ["e3", "e4"],
        "reason": "추정 1,203행 vs 실제 1,200,300행. 통계 갱신 또는 큰 집계를 락 보유 구간 밖으로 옮기는 쿼리 변경이 필요",
    },
    "suggested_actions": [{"action": "ANALYZE public.checkout_order_event", "risk": "low", "performed": False}],
    "completeness": "complete",
}
_STEPS = ["SELECT on pg_stat_activity", "SELECT on pg_stat_statements", "EXPLAIN on checkout_order_event",
          "SELECT on pg_stat_user_tables"]


def run_mock(request, *, emit, cancelled, step_seconds=1.0):
    max_turns = (request.get("options") or {}).get("max_turns", 30)
    for turn, summary in enumerate(_STEPS, start=1):
        if cancelled():
            from monitoring_agent.runner import Cancelled
            raise Cancelled()
        emit("progress", {"turn": turn, "max_turns": max_turns})
        emit("tool_call", {"turn": turn, "tool": "execute_sql", "summary": summary})
        time.sleep(step_seconds)
        emit("tool_result", {"turn": turn, "ok": True, "rows": 4, "truncated": False})
    return {"report": SAMPLE_REPORT, "route": reports.route(SAMPLE_REPORT), "usage": {
        "model": "mock", "model_calls": 0, "turns": len(_STEPS), "input_tokens": 0, "cached_input_tokens": 0,
        "output_tokens": 0, "reasoning_tokens": 0, "cost_usd": 0.0, "sql_executed": len(_STEPS),
        "sql_rejected": 0, "report_rejected": 0, "agent_seconds": len(_STEPS) * step_seconds}}
