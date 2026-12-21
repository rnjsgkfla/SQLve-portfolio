"""MCP messages (JSON-RPC 2.0 over Streamable HTTP, protocol 2025-06-18), answered as one JSON response, no stream.

Only what the tool server needs: initialize, notifications/initialized, ping, tools/list, tools/call.
Tool definitions keep the agents' texts and input schemas as they are (the measured agent's tools, byte for byte).
"""
import json

from dbdp_mcp import __version__

PROTOCOL_VERSION = "2025-06-18"
SUPPORTED_VERSIONS = ("2025-06-18", "2025-11-25")  # same tools/list and tools/call shapes
SERVER_INFO = {"name": "dbdp-mcp-tools", "version": __version__}

PARSE_ERROR = -32700
INVALID_REQUEST = -32600
METHOD_NOT_FOUND = -32601
INVALID_PARAMS = -32602
INTERNAL_ERROR = -32603

_IDEMPOTENT = {"help", "get_table_schema", "compare_rewrite"}


def negotiate(requested):
    """The version answered to initialize: the client's when supported, else ours (the client decides)."""
    return requested if requested in SUPPORTED_VERSIONS else PROTOCOL_VERSION


def initialize_result(version, meta=None):
    """meta: what the tool session is for ({"purpose", "check_digest"}), so the agent can refuse a session that is not
    the one its request is for (DBDP-Agent query_check/input/binding.py)."""
    result = {"protocolVersion": version, "capabilities": {"tools": {"listChanged": False}}, "serverInfo": SERVER_INFO}
    if meta:
        result["_meta"] = meta
    return result


def tool_definition(definition):
    """Agent tool definition ({"type": "function", "function": {...}}) -> MCP tool."""
    function = definition["function"]
    return {"name": function["name"], "description": function["description"], "inputSchema": function["parameters"],
            "annotations": {"readOnlyHint": True, "destructiveHint": False, "openWorldHint": False,
                            "idempotentHint": function["name"] in _IDEMPOTENT}}


def call_result(result, meta):
    """Tool result -> MCP CallToolResult. The text is the result as the agents serialize it (ensure_ascii=False);
    structuredContent is the same JSON parsed back, so both always agree."""
    text = json.dumps(result, ensure_ascii=False, default=str)
    structured = json.loads(text)
    return {"content": [{"type": "text", "text": text}], "structuredContent": structured,
            "isError": structured.get("status") == "error", "_meta": meta}


def response(message_id, result):
    return {"jsonrpc": "2.0", "id": message_id, "result": result}


def error(message_id, code, message, data=None):
    body = {"jsonrpc": "2.0", "id": message_id, "error": {"code": code, "message": message}}
    if data is not None:
        body["error"]["data"] = data
    return body


def dumps(body):
    return json.dumps(body, ensure_ascii=False, default=str).encode()
