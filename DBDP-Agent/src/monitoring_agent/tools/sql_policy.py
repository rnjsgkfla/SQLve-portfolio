"""Read-only SQL policy, two layers (docs/api-spec.md section 6).

1. lexical_problem(): the agent-side guard measured on DBA-Bench (same rejections, same messages).
2. parser_problem(): PostgreSQL 18 parser check (pglast 8.8). Statement rules of the policy `common-harness-v2`
   used for the team's common evaluation, plus two service rules: EXPLAIN ANALYZE runs only on targets that
   allow it, and every function call must be on an allowlist (_ALLOWED_FUNCTIONS).
Both must pass; the database session is read-only as a third layer.

Why an allowlist and not a list of forbidden functions: a forbidden name can be hidden inside a string that
another function executes, e.g. query_to_xml('select pg_advisory_lock(42)', ...), and a read-only session still
runs advisory locks, pg_terminate_backend on same-role sessions and pg_sleep.
"""
import re

from pglast import ast, parse_sql
from pglast.parser import ParseError
from pglast.visitors import Visitor

# ---- 1. lexical guard (measured) -------------------------------------------------------------
_ALLOWED_FIRST_WORDS = {"select", "with", "show", "explain", "table", "values"}
_FORBIDDEN_WORDS = re.compile(
    r"\b(insert|update|delete|merge|upsert|truncate|drop|alter|create|grant|revoke|comment|"
    r"vacuum|cluster|reindex|refresh|copy|call|do|lock|set|reset|discard|listen|notify|"
    r"prepare|execute|deallocate|checkpoint|import|security|"
    r"pg_terminate_backend|pg_cancel_backend|set_config|pg_reload_conf|pg_rotate_logfile|"
    r"pg_stat_reset\w*|pg_switch_wal|pg_create_\w+|pg_drop_\w+|pg_promote|pg_advisory\w*|"
    r"pg_sleep\w*|nextval|setval|lo_\w+|dblink\w*|pg_file_write|pg_read_binary_file)\b"
    r"|\bfor\s+(?:key\s+)?share\b",
    re.IGNORECASE,
)


def _strip_sql_noise(sql):
    sql = re.sub(r"/\*.*?\*/", " ", sql, flags=re.S)
    sql = re.sub(r"--[^\n]*", " ", sql)
    sql = re.sub(r"\$(\w*)\$.*?\$\1\$", "''", sql, flags=re.S)
    sql = re.sub(r"'(?:[^']|'')*'", "''", sql)
    return re.sub(r'"(?:[^"]|"")*"', '""', sql)


def lexical_problem(sql):
    """Why `sql` is not an allowed read-only diagnostic statement, or None."""
    if not isinstance(sql, str) or not sql.strip():
        return "sql_query must be a non-empty string"
    body = _strip_sql_noise(sql).strip().rstrip(";").strip()
    if ";" in body:
        return "only one statement per call is allowed"
    words = body.split(None, 1)
    if not words or words[0].casefold() not in _ALLOWED_FIRST_WORDS:
        return "statement must start with SELECT, WITH, SHOW, EXPLAIN, TABLE or VALUES"
    hit = _FORBIDDEN_WORDS.search(body)
    if hit:
        return f"'{hit.group(0)}' is not allowed in a diagnosis-only read-only query"
    return None


# ---- 2. PostgreSQL 18 parser check ------------------------------------------------------------
# Built from the 156 function names in the 6,870 statements the measured agent ran on DBA-Bench, minus
# server file access (pg_read_file, pg_ls_dir, pg_stat_file), session control (pg_terminate_backend,
# pg_cancel_backend, pg_reload_conf), user-defined functions and names that do not exist in PostgreSQL 18,
# plus common read-only built-ins of the same kinds and the functions SQL syntax turns into (AT TIME ZONE ->
# timezone, SIMILAR TO -> similar_to_escape, ...). On those statements the allowlist rejects 90 of 6,737
# that pass the lexical guard: 71 server file reads, 17 names that do not exist, 2 user functions.
# Functions that execute SQL given as text
# (query_to_xml*, cursor_to_xml, *_to_xml*, ts_stat, ts_rewrite) are deliberately absent.
_ALLOWED_FUNCTIONS = frozenset("""
    count sum avg min max array_agg string_agg json_agg jsonb_agg json_object_agg jsonb_object_agg
    bool_and bool_or every stddev stddev_pop stddev_samp variance var_pop var_samp percentile_cont
    percentile_disc mode corr covar_pop covar_samp regr_slope regr_intercept regr_r2 regr_count
    row_number rank dense_rank percent_rank cume_dist ntile lag lead first_value last_value nth_value
    abs ceil ceiling floor round trunc mod div power sqrt cbrt exp ln log log10 sign width_bucket random
    length char_length character_length octet_length bit_length lower upper initcap left right substr
    substring position strpos replace overlay regexp_replace regexp_match regexp_matches regexp_like
    regexp_count regexp_substr regexp_split_to_table regexp_split_to_array split_part btrim ltrim rtrim
    lpad rpad concat concat_ws format repeat reverse translate starts_with md5 chr ascii to_hex
    quote_ident quote_literal quote_nullable string_to_array array_to_string
    now clock_timestamp statement_timestamp transaction_timestamp timeofday age date_trunc date_part
    date_bin extract make_interval make_date make_time make_timestamp make_timestamptz justify_interval
    justify_hours justify_days to_char to_date to_timestamp to_number isfinite
    timezone overlaps similar_to_escape similar_escape pg_collation_for is_normalized normalize
    array_length array_upper array_lower array_dims array_position array_positions array_remove
    array_append array_prepend array_cat cardinality unnest generate_series generate_subscripts
    to_json to_jsonb row_to_json array_to_json json_build_object jsonb_build_object json_build_array
    jsonb_build_array json_array_elements jsonb_array_elements json_array_elements_text
    jsonb_array_elements_text json_each jsonb_each json_each_text jsonb_each_text json_object_keys
    jsonb_object_keys json_array_length jsonb_array_length jsonb_pretty json_typeof jsonb_typeof
    num_nulls num_nonnulls pg_typeof format_type to_regclass to_regtype to_regproc to_regprocedure
    to_regnamespace to_regrole obj_description col_description shobj_description pg_describe_object
    pg_identify_object acldefault aclexplode pg_has_role
    version current_database current_schema current_schemas current_setting inet_server_addr
    inet_server_port inet_client_addr pg_backend_pid pg_blocking_pids pg_safe_snapshot_blocking_pids
    pg_postmaster_start_time pg_conf_load_time pg_is_in_recovery pg_is_wal_replay_paused pg_lock_status
    pg_stat_statements pg_stat_statements_info pg_mcv_list_items
    pg_size_pretty pg_size_bytes pg_column_size pg_relation_size pg_total_relation_size pg_table_size
    pg_indexes_size pg_database_size pg_tablespace_size pg_tablespace_location pg_relation_filenode
    pg_relation_filepath pg_filenode_relation
    txid_current txid_current_if_assigned txid_current_snapshot txid_status txid_snapshot_xmin
    txid_snapshot_xmax pg_current_xact_id pg_current_xact_id_if_assigned pg_current_snapshot
    pg_snapshot_xmin pg_snapshot_xmax pg_xact_status pg_xact_commit_timestamp pg_last_committed_xact
    mxid_age pg_current_wal_lsn pg_current_wal_insert_lsn pg_current_wal_flush_lsn
    pg_last_wal_receive_lsn pg_last_wal_replay_lsn pg_last_xact_replay_timestamp pg_wal_lsn_diff
    pg_walfile_name pg_walfile_name_offset pg_split_walfile_name pg_control_checkpoint
    pg_control_system pg_control_init pg_control_recovery
    pg_ls_waldir pg_ls_tmpdir pg_ls_logdir pg_ls_archive_statusdir
""".split())
# Read-only families: statistics getters, catalog/definition getters, privilege checks.
_ALLOWED_FAMILIES = re.compile(r"pg_stat_get_\w+|pg_get_\w+|has_\w+_privilege")
_WRITES = (ast.InsertStmt, ast.UpdateStmt, ast.DeleteStmt, ast.MergeStmt)


def function_problem(parts):
    """Why a call of the function named by `parts` (schema-qualified or not) is not allowed, or None."""
    name = parts[-1].lower()
    if len(parts) > 1 and [p.lower() for p in parts[:-1]] != ["pg_catalog"]:
        return f"function {'.'.join(parts)} is not allowed (only built-in pg_catalog functions)"
    if name in _ALLOWED_FUNCTIONS or _ALLOWED_FAMILIES.fullmatch(name):
        return None
    return f"function {parts[-1]} is not on the read-only allowlist of diagnostic functions"


class _Deny(Exception):
    pass


class _Walk(Visitor):
    def visit_FuncCall(self, ancestors, node):
        problem = function_problem([p.sval for p in node.funcname])
        if problem:
            raise _Deny(problem)

    def visit_IntoClause(self, ancestors, node):
        raise _Deny("SELECT ... INTO is not allowed")

    def visit_LockingClause(self, ancestors, node):
        raise _Deny("SELECT ... FOR UPDATE/SHARE is not allowed")

    def visit(self, ancestors, node):
        if isinstance(node, _WRITES):
            raise _Deny(f"{type(node).__name__} is not allowed")
        return super().visit(ancestors, node)


def _explain_analyzes(stmt):
    """True unless every ANALYZE option is explicitly off (ANALYZE false/off/0/no); bare ANALYZE means on."""
    for option in stmt.options or ():
        if option.defname.lower() == "analyze":
            arg = option.arg
            value = None if arg is None else next(
                (getattr(arg, a) for a in ("sval", "ival", "boolval") if hasattr(arg, a)), None)
            if str(value).lower() not in ("false", "off", "0", "no"):
                return True
    return False


def parser_problem(sql, *, allow_explain_analyze):
    """Why the PostgreSQL 18 parser policy rejects `sql`, or None."""
    try:
        statements = parse_sql(sql)
    except ParseError as exc:
        return f"syntax error: {exc.args[0]}"
    if len(statements) != 1:
        return f"exactly one statement is allowed, got {len(statements)}"
    stmt = statements[0].stmt
    top = stmt.query if isinstance(stmt, ast.ExplainStmt) else stmt
    if not isinstance(top, (ast.SelectStmt, ast.VariableShowStmt)):
        return f"{type(stmt).__name__} is not allowed (SELECT, SHOW, EXPLAIN SELECT only)"
    if isinstance(stmt, ast.ExplainStmt) and not allow_explain_analyze and _explain_analyzes(stmt):
        return "EXPLAIN ANALYZE is not allowed on this database (it executes the query); use plain EXPLAIN"
    try:
        _Walk()(statements)
    except _Deny as deny:
        return str(deny)
    return None
