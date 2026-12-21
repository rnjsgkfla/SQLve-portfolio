import pytest

from dbdp_mcp.tools import rewrite_comparison as comparison

@pytest.mark.parametrize(("original", "candidate", "ordered", "semantics"), [
    ([(1,), (None,), (1,)], [(None,), (1,), (1,)], False, "passed"),
    ([(1,), (None,), (1,)], [(None,), (1,)], False, "failed"),
    ([(1,), (None,)], [(None,), (1,)], True, "unknown"),
])
def test_compare_rows_keeps_duplicates_nulls_and_requested_order(original, candidate, ordered, semantics):
    assert comparison._compare_rows(original, candidate, ordered=ordered) == semantics


@pytest.mark.parametrize(("candidate", "reason"), [
    ("DELETE FROM public.comparison_test", "SQL or parameter"),
    ("SELECT random() FROM public.comparison_test", "function"),
    ("SELECT id FROM public.comparison_test LIMIT 1", "LIMIT"),
    ("SELECT id FROM public.comparison_test TABLESAMPLE BERNOULLI (50)", "TABLESAMPLE"),
    ("SELECT id FROM public.comparison_test TABLESAMPLE SYSTEM (50) REPEATABLE (1)", "TABLESAMPLE"),
    ("SELECT id FROM public.comparison_test WHERE id = $1", "concrete parameters"),
])
def test_rejects_unsupported_queries_before_opening_db(monkeypatch, candidate, reason):
    def connect(*args, **kwargs):
        pytest.fail("unsupported query must not open a database connection")

    monkeypatch.setattr(comparison.psycopg, "connect", connect)
    result = comparison.compare_queries("unused", "SELECT id FROM public.comparison_test", candidate, {})
    assert result.semantics == "unknown" and reason in result.reason


@pytest.mark.parametrize("original", [
    "SELECT id FROM public.comparison_test",
    "WITH sampled AS (SELECT id FROM public.comparison_test TABLESAMPLE BERNOULLI (50)) SELECT id FROM sampled",
])
def test_unsupported_comparison_has_no_completed_record(original):
    result, record = comparison.collect_evidence(
        "unused", target_id="fixture", original_sql=original,
        candidate_sql="SELECT id FROM public.comparison_test LIMIT 1", parameters={},
        case_id="case-1", snapshot_id="query_check:request-1",
        allowed_relations=[{"schema_name": "public", "table": "comparison_test"}],
    )
    assert result.semantics == "unknown" and record is None
    assert ("TABLESAMPLE" if "TABLESAMPLE" in original else "LIMIT") in result.reason


def ranked_sql(aggregate, order="price DESC NULLS LAST"):
    return f"""
        WITH ranked AS MATERIALIZED (
            SELECT item, price, qty,
                   row_number() OVER (PARTITION BY item ORDER BY {order}) AS rn
            FROM public.sales WHERE qty <= 85
        )
        SELECT {aggregate} AS result FROM ranked WHERE rn = 1
    """


@pytest.mark.parametrize("sql", [
    ranked_sql("count(*)"),
    ranked_sql("sum(price)"),
    ranked_sql("sum(price)", "price DESC, qty"),
])
def test_ranked_aggregate_accepts_only_peer_invariant_outputs(sql):
    comparison._check_query(sql, {})


@pytest.mark.parametrize("sql", [
    "SELECT row_number() OVER (ORDER BY price) FROM sales",
    "SELECT bool_or(price IS NULL) OVER (ORDER BY item) FROM sales",
    "SELECT public.bool_or(item IS NULL) FROM sales",
    "SELECT bool_or(random() IS NULL) FROM sales",
    ranked_sql("qty"),
    ranked_sql("sum(qty)"),
    ranked_sql("sum(price)", "qty, price"),
    ranked_sql("sum(price)").replace("item, price, qty", "item, qty AS price"),
    ranked_sql("sum(price)").replace("ranked WHERE", "ranked AS r(item, qty, price, rn) WHERE"),
    ranked_sql("count(*) FILTER (WHERE qty > 5)"),
    ranked_sql("count(*)") + " AND qty > 5",
    ranked_sql("count(*)").replace("rn = 1", "rn > 1"),
    ranked_sql("count(*)").replace("ORDER BY price DESC NULLS LAST", ""),
    ranked_sql("count(*)", "random()"),
    ranked_sql("count(*)").replace("row_number()", "rank()"),
    ranked_sql("count(*)").replace("row_number()", "public.row_number()"),
    ranked_sql("count(*)").replace("FROM ranked", "FROM ranked JOIN sales USING (item)"),
    ranked_sql("count(*)") + " UNION ALL SELECT row_number() OVER () FROM sales",
])
def test_ambiguous_ranking_never_opens_db(monkeypatch, sql):
    monkeypatch.setattr(comparison.psycopg, "connect", lambda *a, **kw: pytest.fail("unexpected DB call"))
    valid = "SELECT item FROM public.sales"
    for left, right in [(sql, valid), (valid, sql)]:
        assert comparison.compare_queries("unused", left, right, {}).semantics == "unknown"
