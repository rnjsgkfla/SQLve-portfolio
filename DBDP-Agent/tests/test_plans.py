import json

import pytest

from monitoring_agent.tools import plans
from monitoring_agent.tools.limits import MODEL_RESULT_MAX_CHARS, json_chars



def test_statement_options():
    stmt, generic = plans.explain_statement("select * from orders where id = 1;", analyze=False,
                                            allow_explain_analyze=False)
    assert stmt == "EXPLAIN (FORMAT JSON) select * from orders where id = 1" and not generic
    stmt, generic = plans.explain_statement("select * from orders where customer_id = $1", analyze=False,
                                            allow_explain_analyze=False)
    assert stmt.startswith("EXPLAIN (FORMAT JSON, GENERIC_PLAN) ") and generic
    stmt, _ = plans.explain_statement("select 1", analyze=True, allow_explain_analyze=True)
    assert stmt == "EXPLAIN (FORMAT JSON, ANALYZE, BUFFERS) select 1"


@pytest.mark.parametrize("sql, allow, reason", [
    ("select 1", False, "EXPLAIN ANALYZE is not allowed on this database"),
    ("select * from t where id = $1", True, "substitute literal values"),
    ("delete from orders", True, "exactly one SELECT statement"),
    ("explain select 1", True, "exactly one SELECT statement"),
    ("select 1; select 2", True, "exactly one SELECT statement"),
    ("select pg_advisory_lock(1)", True, "pg_advisory_lock"),
    ("select query_to_xml('select 1', true, false, '')", True, "not on the read-only allowlist"),
    ("select * from orders for update", True, "'update' is not allowed"),
    ("select from", True, "syntax error"),
    ("", True, "non-empty SELECT"),
])
def test_rejected_before_running(sql, allow, reason):
    with pytest.raises(ValueError, match=reason):
        plans.explain_statement(sql, analyze=True if allow or "ANALYZE" in reason else False,
                                allow_explain_analyze=allow)


def test_synthetic_plan():
    plan = [{"Plan": {"Node Type": "Seq Scan", "Relation Name": "demo",
                      "Actual Rows": 3, "Plan Rows": 4, "Actual Loops": 1,
                      "Actual Total Time": 1.25}, "Execution Time": 2.5}]
    measured = plans.summarize(plan, analyze=True, generic=False)
    assert measured["execution_ms"] == 2.5
    assert measured["nodes"][0]["relation"] == "demo"
    estimated = plans.summarize(plan, analyze=False, generic=True)
    assert estimated.get("execution_ms") is None


def _deep_plan(levels, condition_chars=40):
    def node(i):
        n = {"Node Type": "Nested Loop" if i < levels - 1 else "Index Scan", "Plan Rows": 100, "Total Cost": 1000.5 + i,
             "Actual Rows": 90.0, "Actual Loops": 3, "Actual Total Time": 12.345, "Shared Hit Blocks": 1234,
             "Join Filter": f"(t{i}.a = t{i + 1}.b)" + " AND x" * (condition_chars // 6), "Relation Name": f"store_sales_{i}"}
        if i < levels - 1:
            n["Plans"] = [node(i + 1)]
        return n
    return [{"Plan": node(0), "Planning Time": 1.2, "Execution Time": 350.0}]


def test_large_plans_fit_what_the_model_sees():
    shortened = plans.summarize(_deep_plan(20, condition_chars=600), analyze=True, generic=False)
    assert json_chars(shortened) <= MODEL_RESULT_MAX_CHARS and shortened["conditions_shortened"] and "nodes_omitted" not in shortened
    assert shortened["node_count"] == 20 and len(shortened["nodes"]) == 20  # shortening alone was enough
    cut = plans.summarize(_deep_plan(80), analyze=True, generic=False)
    assert json_chars(cut) <= MODEL_RESULT_MAX_CHARS and cut["truncated"]
    assert cut["nodes_omitted"] == 80 - len(cut["nodes"]) > 0 and cut["nodes"][0]["id"] == 1
    assert list(cut)[-1] == "nodes" and "smaller part" in cut["truncation_hint"]
