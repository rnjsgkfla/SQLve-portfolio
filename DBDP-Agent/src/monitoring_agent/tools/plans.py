"""explain_plan: the execution plan of one SELECT as a compact node list (service tool, not in DBA-Bench).

execute_sql can already run EXPLAIN, but a JSON plan of a real query is often longer than the 12,000 characters the
model sees. This tool runs EXPLAIN (FORMAT JSON) itself and returns one short record per plan node, with
estimated values always and measured values (rows, loops, time, buffers) only when analyze=true ran the query.
A statement with $1-style parameters gets a generic plan (PostgreSQL 16+); measuring it needs literal values.
The summary is sized to what the model sees (limits.MODEL_RESULT_MAX_CHARS): long condition texts are shortened
first, then the last nodes in plan order are left out, and the result says how many.
"""
import json

from pglast import ast, parse_sql
from pglast.parser import ParseError
from pglast.visitors import Visitor

from monitoring_agent.tools.limits import MODEL_RESULT_MAX_CHARS, json_chars
from monitoring_agent.tools.sql_policy import lexical_problem, parser_problem

CONDITION_MAX_CHARS = 160  # per condition text, applied only when the plan does not fit

DESCRIPTION = (
    "Show the execution plan of one SELECT statement as a compact list of plan nodes: node type, relation, index, "
    "join type, conditions, estimated rows and cost, and with analyze=true the actual rows, loops, time, rows removed "
    "by filters, buffers, temp blocks and sort method. Plain EXPLAIN does not run the query; analyze=true runs it and "
    "is allowed only where EXPLAIN ANALYZE is allowed. Statements with $1-style parameters get a generic plan; "
    "analyze needs literal values.")


def tool_schema():
    return {"type": "function", "function": {
        "name": "explain_plan",
        "description": DESCRIPTION,
        "parameters": {"type": "object", "properties": {
            "sql_query": {"type": "string", "description": "One SELECT (or WITH ... SELECT) statement, without EXPLAIN"},
            "analyze": {"type": "boolean", "description": "Run the query and report measured values (default false)"},
        }, "required": ["sql_query"]},
    }}


class _Params(Visitor):
    found = False

    def visit_ParamRef(self, ancestors, node):
        self.found = True


def explain_statement(sql, *, analyze, allow_explain_analyze, verbose=False):
    """(EXPLAIN statement, generic_plan) or raises ValueError with the reason it is not run."""
    if not isinstance(sql, str) or not sql.strip():
        raise ValueError("sql_query must be a non-empty SELECT statement")
    sql = sql.strip().rstrip(";").strip()
    try:
        statements = parse_sql(sql)
    except ParseError as exc:
        raise ValueError(f"syntax error: {exc.args[0]}") from None
    if len(statements) != 1 or not isinstance(statements[0].stmt, ast.SelectStmt):
        raise ValueError("explain_plan takes exactly one SELECT statement (without EXPLAIN)")
    finder = _Params()
    finder(statements)
    if finder.found and analyze:
        raise ValueError("the statement has $n parameters; substitute literal values to measure it")
    options = ["FORMAT JSON"] + (["ANALYZE", "BUFFERS"] if analyze else []) + (["GENERIC_PLAN"] if finder.found else [])
    if verbose:
        options.append("VERBOSE")
    statement = f"EXPLAIN ({', '.join(options)}) {sql}"
    problem = lexical_problem(sql) or parser_problem(statement, allow_explain_analyze=allow_explain_analyze)
    if problem:
        raise ValueError(problem)
    return statement, finder.found


_CONDITIONS = ("Index Cond", "Hash Cond", "Merge Cond", "Join Filter", "Filter", "Recheck Cond", "One-Time Filter")


def summarize(plan_json, *, analyze, generic, max_chars=MODEL_RESULT_MAX_CHARS):
    """EXPLAIN (FORMAT JSON) output -> compact result for the model, at most max_chars of JSON text."""
    if isinstance(plan_json, str):
        plan_json = json.loads(plan_json)
    top = plan_json[0]
    nodes = []

    def walk(node, depth, parent):
        node_id = len(nodes) + 1
        loops = node.get("Actual Loops") or 1
        record = {"id": node_id, "parent": parent, "depth": depth, "node": node.get("Node Type")}
        if node.get("Parent Relationship") not in (None, "Outer", "Inner", "Member"):
            record["role"] = node.get("Subplan Name") or node.get("Parent Relationship")
        for key, name in (("Relation Name", "relation"), ("Alias", "alias"), ("Index Name", "index"),
                          ("Join Type", "join"), ("Strategy", "strategy"), ("Sort Key", "sort_key")):
            if node.get(key) is not None and not (key == "Alias" and node.get(key) == node.get("Relation Name")):
                record[name] = node[key]
        conditions = {k.lower().replace(" ", "_"): node[k] for k in _CONDITIONS if node.get(k)}
        if conditions:
            record["conditions"] = conditions
        record["est_rows"] = node.get("Plan Rows")
        record["total_cost"] = node.get("Total Cost")
        if analyze and "Actual Rows" in node:
            record["actual_rows"] = node.get("Actual Rows")
            record["loops"] = loops
            record["total_ms"] = round(node.get("Actual Total Time", 0) * loops, 3)
            for key, name in (("Rows Removed by Filter", "rows_removed_by_filter"),
                              ("Rows Removed by Join Filter", "rows_removed_by_join_filter"),
                              ("Rows Removed by Index Recheck", "rows_removed_by_recheck"),
                              ("Heap Fetches", "heap_fetches"), ("Shared Hit Blocks", "shared_hit"),
                              ("Shared Read Blocks", "shared_read"), ("Temp Read Blocks", "temp_read"),
                              ("Temp Written Blocks", "temp_written"), ("Sort Method", "sort_method"),
                              ("Sort Space Type", "sort_space"), ("Sort Space Used", "sort_kb"),
                              ("Hash Batches", "hash_batches"), ("Peak Memory Usage", "peak_memory_kb"),
                              ("Workers Planned", "workers_planned"), ("Workers Launched", "workers_launched")):
                if node.get(key):
                    record[name] = node[key]
        elif node.get("Workers Planned"):
            record["workers_planned"] = node["Workers Planned"]
        nodes.append(record)
        children = node.get("Plans") or []
        for child in children:
            walk(child, depth + 1, node_id)
        if analyze and "Actual Rows" in node:
            # Exclusive time: own total minus the children's (approximate under parallel workers and InitPlans).
            child_ms = sum(n["total_ms"] for n in nodes if n["parent"] == node_id and "total_ms" in n)
            record["self_ms"] = round(max(record["total_ms"] - child_ms, 0.0), 3)

    walk(top["Plan"], 0, None)
    head = {"status": "success", "mode": "measured" if analyze else "estimated", "generic_plan": generic}
    if analyze:
        head.update(planning_ms=top.get("Planning Time"), execution_ms=top.get("Execution Time"))
    head["node_count"] = len(nodes)
    head["note"] = ("measured on this database by running the query once; times include instrumentation" if analyze
                    else "estimates from the planner; the query was not run")
    head = {k: v for k, v in head.items() if v is not None}
    return _fit(head, nodes, max_chars)


def _fit(head, nodes, max_chars):
    """Notes first, nodes last; shorten conditions, then leave out the last nodes until it fits max_chars."""
    def build(kept, notes):
        return {**head, **notes, "nodes": kept}

    result = build(nodes, {})
    if json_chars(result) <= max_chars:
        return result
    shortened = [dict(n, conditions={k: (v if len(v) <= CONDITION_MAX_CHARS else v[:CONDITION_MAX_CHARS] + "…")
                                     for k, v in n["conditions"].items()}) if "conditions" in n else n
                 for n in nodes]
    notes = {"truncated": True, "conditions_shortened": True,
             "truncation_hint": "Condition texts were shortened to fit the result size."}
    result = build(shortened, notes)
    kept = shortened
    while json_chars(result) > max_chars and len(kept) > 1:
        kept = kept[: max(1, min(len(kept) - 1, len(kept) * max_chars // json_chars(result)))]
        notes.update(nodes_omitted=len(nodes) - len(kept),
                     truncation_hint=("Condition texts were shortened and the last nodes in plan order were left "
                                      "out to fit the result size; explain a smaller part of the query (for example "
                                      "one subquery or CTE)."))
        result = build(kept, notes)
    return result
