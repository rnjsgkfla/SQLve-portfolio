import pytest

from monitoring_agent.tools.sql_policy import lexical_problem, parser_problem

ALLOWED = [
    "SELECT pid, state FROM pg_stat_activity",
    "WITH t AS (SELECT 1 AS x) SELECT x FROM t",
    "SHOW work_mem",
    "EXPLAIN SELECT * FROM pg_class",
    "SELECT 'drop table x' AS note",  # keywords inside literals are fine
]
DENIED = [
    "DELETE FROM orders",
    "SELECT 1; SELECT 2",
    "ANALYZE orders",
    "SELECT pg_terminate_backend(123)",
    "SELECT * FROM orders FOR UPDATE",
    "WITH d AS (DELETE FROM orders RETURNING *) SELECT * FROM d",
    "SET work_mem = '1GB'",
    "SELECT pg_sleep(10)",
]


@pytest.mark.parametrize("sql", ALLOWED)
def test_allowed(sql):
    assert lexical_problem(sql) is None
    assert parser_problem(sql, allow_explain_analyze=False) is None


@pytest.mark.parametrize("sql", DENIED)
def test_denied_by_both_layers(sql):
    assert lexical_problem(sql) is not None
    assert parser_problem(sql, allow_explain_analyze=True) is not None


@pytest.mark.parametrize("sql", ["EXPLAIN ANALYZE SELECT 1", "EXPLAIN (ANALYZE, BUFFERS) SELECT 1",
                                 "EXPLAIN (ANALYZE on) SELECT 1"])
def test_explain_analyze_only_where_allowed(sql):
    assert "EXPLAIN ANALYZE is not allowed" in parser_problem(sql, allow_explain_analyze=False)
    assert parser_problem(sql, allow_explain_analyze=True) is None


def test_explain_analyze_off_is_plain_explain():
    assert parser_problem("EXPLAIN (ANALYZE off, COSTS) SELECT 1", allow_explain_analyze=False) is None


def test_parser_catches_what_the_lexical_guard_misses():
    # Quoted function names slip past the word list; the parser sees the call.
    sql = 'SELECT "pg_terminate_backend"(1)'
    assert lexical_problem(sql) is None
    assert "pg_terminate_backend" in parser_problem(sql, allow_explain_analyze=False)


# SQL hidden in a string, server file access, user functions: rejected by the function allowlist.
ALLOWLIST_DENIED = [
    "SELECT query_to_xml('select pg_advisory_lock(42)', true, false, '')",
    "SELECT query_to_xml_and_xmlschema('select pg_sleep(30)', true, false, '')",
    "SELECT table_to_xml('orders', true, false, '')",
    "SELECT * FROM ts_stat('select to_tsvector(note) from orders')",
    "SELECT pg_read_file('postgresql.conf')",
    "SELECT * FROM pg_ls_dir('.')",
    "SELECT pg_stat_file('postgresql.conf')",
    "SELECT public.ops_run_batch()",
    "SELECT myschema.count(1)",
    'SELECT "pg_advisory_lock"(1)',
]


@pytest.mark.parametrize("sql", ALLOWLIST_DENIED)
def test_allowlist_rejects_what_the_word_list_misses(sql):
    assert lexical_problem(sql) is None
    assert "function" in parser_problem(sql, allow_explain_analyze=True)


@pytest.mark.parametrize("sql", [
    "SELECT pg_size_pretty(pg_total_relation_size('pg_class'::regclass))",
    "SELECT pid, pg_blocking_pids(pid), now() - xact_start FROM pg_stat_activity",
    "SELECT pg_stat_get_numscans('pg_class'::regclass), pg_get_indexdef(indexrelid) FROM pg_index LIMIT 1",
    "SELECT pg_catalog.current_setting('work_mem'), has_table_privilege('pg_class', 'SELECT')",
    "SELECT extract(epoch FROM now() AT TIME ZONE 'UTC'), date_trunc('minute', now())",
    "SELECT queryid, calls, round(mean_exec_time::numeric, 2) FROM pg_stat_statements ORDER BY 2 DESC LIMIT 5",
    "SELECT * FROM pg_ls_waldir() LIMIT 1",
])
def test_allowlist_keeps_diagnostic_functions(sql):
    assert lexical_problem(sql) is None
    assert parser_problem(sql, allow_explain_analyze=False) is None
