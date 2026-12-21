"""Tool definitions shown to the model.

Wording follows the DBA-Bench tool descriptions (Apache-2.0, see NOTICE) so the model sees the tools it was
evaluated with; the parts that do not exist in the service (the frozen `history` surface, other tools) are removed.
"""
from monitoring_agent.tools import logs, metrics, plans

MAX_ROWS = 200
MAX_RESULT_BYTES = 32 * 1024

EXECUTE_SQL = {"type": "function", "function": {
    "name": "execute_sql",
    "description": (
        "Execute SQL on the current PostgreSQL instance. The result has at most 200 rows and no more than 32 KiB; "
        "beyond that, truncated=true is set and truncation_hint is attached; in that case narrow the query window: "
        "select only the columns you need, add WHERE/LIMIT, or aggregate and then page through the result."),
    "parameters": {"type": "object", "properties": {
        "sql_query": {"type": "string", "description": "SQL statement to execute"},
    }, "required": ["sql_query"]},
}}

HELP = {"type": "function", "function": {
    "name": "help",
    "description": (
        "Get help information about the tools available in the current environment\n"
        "Call definition (JSON): {\"name\":\"help\",\"description\":\"List the public tools of the current "
        "environment, or get the full parameters and structured call definition of one tool.\",\"parameters\":"
        "[{\"name\":\"tool_name\",\"type\":\"string\",\"required\":false,\"description\":\"Omit it to list the "
        "tools; pass a tool name to get that tool's detailed definition.\"}]}"),
    "parameters": {"type": "object", "properties": {
        "tool_name": {"type": "string", "description": "Tool name; omit it to return the list of all tools"},
    }, "required": []},
}}

TRUNCATION_HINT = ("Result truncated: select only the columns you need, add WHERE/LIMIT, or aggregate and then "
                   "page through the result.")


def help_result(tools, tool_name=None, capabilities=None):
    """Result of the help tool for the tools offered in this session.

    capabilities: extra per-tool details returned with that tool's definition (the query_metrics catalog).
    """
    by_name = {t["function"]["name"]: t["function"] for t in tools}
    if not tool_name:
        return {"status": "success", "tools": [{"name": n, "description": f["description"].split("\n")[0]}
                                               for n, f in by_name.items()]}
    if tool_name not in by_name:
        return {"status": "error", "error": f"unknown tool {tool_name!r}; available: {', '.join(by_name)}"}
    result = {"status": "success", "tool": tool_name, "definition": by_name[tool_name]}
    if capabilities and tool_name in capabilities:
        result["capabilities"] = capabilities[tool_name]
    return result


def tools_for(target):
    """Tools offered for a target, before submit. Same order as the measured run (query_metrics, read_log, help,
    execute_sql); the metric and log tools only when the target has that source; explain_plan is a service tool."""
    tools = []
    if metrics.available(target):
        tools.append(metrics.tool_schema(target))
    if target.log_dir:
        tools.append(logs.tool_schema())
    return tools + [HELP, EXECUTE_SQL, plans.tool_schema()]
