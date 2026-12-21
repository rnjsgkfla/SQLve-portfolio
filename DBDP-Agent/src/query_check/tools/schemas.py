"""The tools the model may call. Their scope is fixed to the developer's SQL; the model never writes SQL
(no execute_sql, unlike the monitoring agent). Each maps to one provider call (tools/provider.py).

The four TOOLS are always offered. HISTORY_TOOLS (#71) are offered only when the provider has them: a backend tool
session through the MCP tool server (DBDP-MCP#39 wraps the backend's history API, DBDP-Server#159). Their
definitions live here, so that the tool server and the agent offer the same text."""
import re

def _tool(name, description, properties=None):
    return {"type": "function", "function": {
        "name": name, "description": description,
        "parameters": {"type": "object", "properties": properties or {}, "required": []}}}


GET_EXECUTION_PLAN = _tool(
    "get_execution_plan",
    "Execution plan of the SQL under check, as a compact node list with rule-based signals (node ids match). "
    "analyze=false (default) shows planner estimates without running the query; analyze=true runs it once and adds "
    "actual rows, time and buffers, and is allowed only on a staging target with parameter values. The SQL is "
    "executed at most once per check (the baseline already did it on staging); a later analyze=true returns that "
    "same measurement.",
    {"analyze": {"type": "boolean", "description": "Run the query and measure it (default false)."}})
GET_TABLE_SCHEMA = _tool(
    "get_table_schema",
    "Tables of the SQL under check: columns and types, NOT NULL, index definitions, PK/UNIQUE/FK constraints, "
    "estimated rows, size, and modifications since the last ANALYZE.")
GET_PREVIOUS_QUERIES = _tool(
    "get_previous_queries",
    "Existing statements from pg_stat_statements, one per queryid: executions of this same statement (any constant "
    "values) and the most frequently executed other statements that use the same tables, with calls, mean time and "
    "whether they write.",
    {"limit": {"type": "integer", "minimum": 1, "maximum": 20,
               "description": "How many statements on the same tables to show, by calls (default 5)."}})
GET_OPERATION_LOGS = _tool(
    "get_operation_logs",
    "Operational state of the tables of the SQL under check: cumulative scan and change counters per table and "
    "index, current locks and waits on them, recent scan rates from monitoring, and PostgreSQL server log lines "
    "mentioning the tables (or match_key). Unconfigured sources are reported as errors.",
    {"match_key": {"type": "string", "description": "Log keyword instead of the table names (case-insensitive)."},
     "start_timestamp": {"type": "string", "description": "UTC log window start, YYYY-MM-DD HH:mm:ss; with end."},
     "end_timestamp": {"type": "string", "description": "UTC log window end, YYYY-MM-DD HH:mm:ss; with start."}})

TOOLS = [GET_EXECUTION_PLAN, GET_TABLE_SCHEMA, GET_PREVIOUS_QUERIES, GET_OPERATION_LOGS]
NAMES = {t["function"]["name"] for t in TOOLS}

_WINDOW = {
    "start_timestamp": {"type": "string", "description": "UTC window start, YYYY-MM-DD HH:mm:ss (default: 24 hours "
                                                         "before the end; at most 7 days ago)."},
    "end_timestamp": {"type": "string", "description": "UTC window end, YYYY-MM-DD HH:mm:ss (default: now)."},
}
GET_QUERY_HISTORY = _tool(
    "get_query_history",
    "Collected history of the SQL under check (same statement with any constant or bind values) over a time window "
    "of up to 7 days: executions per interval (calls, mean time, blocks read and hit) with the slowest interval, lock "
    "waits this statement suffered (with the blocking sessions' last statements), and lock waits it caused. "
    "tracking='top_only' means minutes were recorded only when the statement was among the top 10, so a missing "
    "minute does not mean it did not run. coverage shows how many minutes collection actually ran. "
    "With query_id it shows the same history for another statement instead, such as a blocking query.",
    {"query_id": {"type": "string", "description": "A query_id shown in this session's history results (a waiting or "
                                                   "blocking query of a lock wait, or a query using a table), copied "
                                                   "exactly. Other query ids are refused. Default: the SQL under "
                                                   "check."},
     **_WINDOW})
GET_TABLE_HISTORY = _tool(
    "get_table_history",
    "Collected history of the tables used by the SQL under check over a time window of up to 7 days: scan and row "
    "change activity per interval, latest dead tuples and size, lock waits on the table (with waiting and blocking "
    "statements), and other recorded statements that use the table (reads, writes, DDL). table limits it to one of "
    "the SQL's tables.",
    {"table": {"type": "string", "description": "One table of the SQL under check (table or schema.table)."},
     **_WINDOW})
HISTORY_TOOLS = [GET_QUERY_HISTORY, GET_TABLE_HISTORY]
HISTORY_SCOPES = {"get_query_history": "query", "get_table_history": "table"}
_TIME = re.compile(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}")
_QUERY_ID = re.compile(r"-?\d{1,19}")


def tools_for(history):
    """The tool definitions offered to the model: the four, plus the history tools when the provider has them."""
    return TOOLS + (HISTORY_TOOLS if history else [])


def call(provider, context, name, args, evidence_id):
    """Runs one tool call on the provider; a bad call returns an error the model can read."""
    if name == "get_execution_plan":
        analyze = args.get("analyze", False)
        if not isinstance(analyze, bool):
            return {"status": "error", "error": "analyze must be true or false"}
        return provider.execution_plan(context, evidence_id, analyze=analyze)
    if name == "get_table_schema":
        return provider.table_schema(context, evidence_id)
    if name == "get_previous_queries":
        limit = args.get("limit")
        if limit is None:
            return provider.previous_queries(context, evidence_id)
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 20:
            return {"status": "error", "error": "limit must be an integer from 1 to 20"}
        return provider.previous_queries(context, evidence_id, limit=limit)
    if name == "get_operation_logs":
        keys = ("match_key", "start_timestamp", "end_timestamp")
        if any(k in args and not isinstance(args[k], str) for k in keys):
            return {"status": "error", "error": "match_key, start_timestamp and end_timestamp must be strings"}
        if ("start_timestamp" in args) != ("end_timestamp" in args):
            return {"status": "error", "error": "start_timestamp and end_timestamp must be given together"}
        return provider.operation_logs(context, evidence_id, **{k: args[k] for k in keys if k in args})
    if name in HISTORY_SCOPES:
        scope = HISTORY_SCOPES[name]
        keys = ("start_timestamp", "end_timestamp") + (("table",) if scope == "table" else ("query_id",))
        if any(k in args and not isinstance(args[k], str) for k in keys):
            return {"status": "error", "error": f"{', '.join(keys)} must be strings"}
        for key in ("start_timestamp", "end_timestamp"):
            if args.get(key) and not _TIME.fullmatch(args[key].strip()):
                return {"status": "error", "error": f"{key} must be YYYY-MM-DD HH:mm:ss (UTC)"}
        if args.get("query_id") and not _is_query_id(args["query_id"]):
            return {"status": "error", "error": "query_id must be a query_id from this session's history results "
                                                "(a 64-bit integer, as a string)"}
        return provider.history(context, evidence_id, scope, **{k: args[k].strip() for k in keys if args.get(k)})
    return {"status": "error", "error": f"unknown tool {name}"}


def _is_query_id(value):
    """A pg_stat_statements queryid (signed 64-bit) written as a string."""
    value = value.strip()
    return bool(_QUERY_ID.fullmatch(value)) and -2 ** 63 <= int(value) < 2 ** 63
