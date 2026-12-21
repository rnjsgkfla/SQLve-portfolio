"""Tools through the MCP tool server (DBDP-MCP) instead of a direct database connection.

The backend owns the target's connection details and issues a tool session; the agent gets only the MCP URL and a
bearer token. The tool server wraps this repository's own tool functions, so tool definitions and results are the
ones the agent was measured with.

- McpClient: synchronous MCP client (Streamable HTTP, protocol 2025-06-18, one JSON response per request).
  initialize -> notifications/initialized -> tools/list, tools/call. An unknown connection (404, e.g. the tool
  server restarted) is opened again once; an ended or expired session (401) raises McpSessionEnded.
  A tools/call is sent again only when it never reached the server (connect errors): a read timeout may mean the
  call is still running there, and a staging measurement runs at most once per check.
  The initialize result's _meta (server_meta) says what the session is for: purpose, and for a query check the
  digest of the check it is bound to (query_check/input/binding.py).
- McpExecutor: the PostgresExecutor interface (open/close/run/sql_check/audit_rejected/unreachable) for the
  monitoring runner. The offered tools come from the tool server. The SQL policy is still checked here first, so a
  rejected statement is answered with the measured agent's wording without a round trip; the tool server checks again.
"""
import json
import time

import httpx

from monitoring_agent.tools.http_budget import timeout_options
from monitoring_agent.tools.postgres import TargetUnreachable
from monitoring_agent.tools.sql_policy import parser_problem

PROTOCOL_VERSION = "2025-06-18"
TOOL_TIMEOUT_SECONDS = 660  # a staging measurement may run up to 600 s inside one call
# Failures before the request left this process: safe to send again whatever the method.
_NOT_SENT = (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout)
# Idle pooled connections are dropped before the tool server's keep-alive (uvicorn: 5 s) closes them, so a tools/call
# is not written into a connection the server is closing (that error could not be told apart from a sent call).
_KEEPALIVE_SECONDS = 3.0


class McpUnavailable(RuntimeError):
    """The tool server did not answer, or answered with a protocol error."""


class McpInvalidResponse(McpUnavailable):
    """The server returned an invalid JSON or MCP response shape."""


class McpResponseTimeout(McpUnavailable):
    """The response timed out after a request may already have been processed."""


class McpSessionEnded(McpUnavailable):
    """The tool session is unknown, ended or expired (HTTP 401)."""


class ToolSessionMismatch(TargetUnreachable):
    """The tool session is not the one this request is for (another purpose or another check). Nothing was called;
    retrying with the same session fails the same way."""
    retryable = False


class McpClient:
    def __init__(self, url, token, *, client_name, timeout_seconds=TOOL_TIMEOUT_SECONDS, transport=None):
        self.url = url
        self.client_name = client_name
        self._http = httpx.Client(timeout=timeout_seconds, transport=transport,
                                  limits=httpx.Limits(keepalive_expiry=_KEEPALIVE_SECONDS),
                                  headers={"Authorization": f"Bearer {token}",
                                           "Accept": "application/json, text/event-stream"})
        self._connection = None
        self._next_id = 0
        self.server_meta = {}   # the initialize result's _meta: {"purpose", "check_digest" (query checks)}

    # ---- transport ---------------------------------------------------------------------------------
    def _post(self, message):
        headers = {}
        if self._connection:
            headers = {"Mcp-Session-Id": self._connection, "MCP-Protocol-Version": PROTOCOL_VERSION}
        # One retry. A tools/call is retried only if it never left (see _NOT_SENT); the other methods are safe to repeat.
        retry_on = _NOT_SENT if message.get("method") == "tools/call" else httpx.TransportError
        for attempt in (1, 2):
            try:
                return self._http.post(self.url, json=message, headers=headers,
                                       **timeout_options(self._http))
            except httpx.TransportError as exc:
                if attempt == 2 or not isinstance(exc, retry_on):
                    error = McpResponseTimeout if isinstance(exc, httpx.ReadTimeout) else McpUnavailable
                    raise error(f"tool server unreachable: {type(exc).__name__}") from None

    def _request(self, method, params=None, *, reconnect=True):
        self._next_id += 1
        response = self._post({"jsonrpc": "2.0", "id": self._next_id, "method": method, "params": params or {}})
        if response.status_code == 401:
            raise McpSessionEnded("the tool session has ended or expired")
        if response.status_code == 404 and reconnect and method != "initialize":
            self._initialize()  # the tool server forgot the connection (restart): open it again once
            return self._request(method, params, reconnect=False)
        if response.status_code != 200:
            raise McpUnavailable(f"tool server answered HTTP {response.status_code} to {method}")
        try:
            body = response.json()
        except ValueError:
            raise McpInvalidResponse(f"invalid MCP JSON for {method}") from None
        if not isinstance(body, dict):
            raise McpInvalidResponse(f"invalid MCP response for {method}")
        if "error" in body:
            error = body["error"]
            if not isinstance(error, dict):
                raise McpInvalidResponse(f"invalid MCP error for {method}")
            raise McpUnavailable(f"{method} failed: {error.get('message')}")
        result = body.get("result")
        if not isinstance(result, dict):
            raise McpInvalidResponse(f"invalid MCP result for {method}")
        return response, result

    def _initialize(self):
        self._connection = None
        response, result = self._request("initialize", {
            "protocolVersion": PROTOCOL_VERSION, "capabilities": {},
            "clientInfo": {"name": self.client_name, "version": "0.1.0"}})
        if result.get("protocolVersion") != PROTOCOL_VERSION:
            raise McpUnavailable(f"tool server speaks protocol {result.get('protocolVersion')}")
        self._connection = response.headers.get("mcp-session-id")
        if not self._connection:
            raise McpUnavailable("tool server gave no Mcp-Session-Id")
        self.server_meta = self._metadata(result)
        self._post({"jsonrpc": "2.0", "method": "notifications/initialized"})

    # ---- MCP ---------------------------------------------------------------------------------------
    def open(self):
        self._initialize()

    def list_tools(self):
        """Tool definitions in the agents' format ({"type": "function", "function": {...}}), in the server's order."""
        _, result = self._request("tools/list")
        return [{"type": "function", "function": {"name": t["name"], "description": t["description"],
                                                  "parameters": t["inputSchema"]}} for t in result["tools"]]

    def call_tool(self, name, arguments):
        """(result, meta): the tool's result object and the values for the agent only (call_id, raw_plan, facts)."""
        _, result = self._request("tools/call", {"name": name, "arguments": arguments})
        structured = result.get("structuredContent")
        if structured is None:  # servers that send text only
            try:
                structured = json.loads(result["content"][0]["text"])
            except (IndexError, KeyError, TypeError, ValueError):
                raise McpInvalidResponse("invalid MCP text tool result") from None
        if not isinstance(structured, dict):
            raise McpInvalidResponse("invalid MCP tool result")
        return structured, self._metadata(result)

    @staticmethod
    def _metadata(result):
        meta = result.get("_meta")
        if meta is None:
            return {}
        if not isinstance(meta, dict):
            raise McpInvalidResponse("invalid MCP metadata")
        return meta

    def close(self):
        if self._connection:
            try:
                self._http.delete(self.url, **timeout_options(self._http, cleanup=True),
                                  headers={"Mcp-Session-Id": self._connection,
                                           "MCP-Protocol-Version": PROTOCOL_VERSION})
            except httpx.HTTPError:
                pass
            self._connection = None
        self._http.close()


def _connection_lost(result):
    return isinstance(result, dict) and str(result.get("error", "")).startswith("database connection lost")


class McpExecutor:
    """Monitoring tools through the tool server; same interface as PostgresExecutor."""

    def __init__(self, client, audit, *, allow_explain_analyze):
        self.client = client
        self.audit = audit
        self.allow_explain_analyze = allow_explain_analyze
        self.offered_tools = None   # filled by open(): the tool server's tools for this session
        self.unreachable = False

    def open(self):
        try:
            self.client.open()
            purpose = self.client.server_meta.get("purpose")
            if purpose != "incident":
                self.client.close()
                raise ToolSessionMismatch(f"the tool session is for {purpose or 'an unstated purpose'}, "
                                          f"not a diagnosis")
            self.offered_tools = self.client.list_tools()
        except McpUnavailable as exc:
            raise TargetUnreachable(f"tool server: {exc}") from exc

    def close(self):
        self.client.close()

    def sql_check(self, sql):
        return parser_problem(sql, allow_explain_analyze=self.allow_explain_analyze)

    def audit_rejected(self, rejected, turn):
        self.audit.write(evidence_id=rejected.evidence_id, turn=turn, tool="execute_sql", sql=rejected.sql,
                         allowed=False, reason=rejected.reason)

    def run(self, name, args, evidence_id, turn):
        started = time.monotonic()
        meta = {}
        try:
            result, meta = self.client.call_tool(name, args)
        except McpSessionEnded:
            self.unreachable = True
            result = {"status": "error", "error": "database connection lost: the tool session has ended"}
        except McpUnavailable as exc:
            self.unreachable = True
            result = {"status": "error", "error": f"database connection lost: {exc}"}
        if _connection_lost(result):
            self.unreachable = True
        # Local record linking this agent's evidence id to the tool server's call id (its audit log has the rest).
        self.audit.write(evidence_id=evidence_id, turn=turn, tool=name, sql=args.get("sql_query"),
                         mcp_call_id=meta.get("call_id"), status=result.get("status"),
                         ms=round((time.monotonic() - started) * 1000), error=result.get("error"))
        return result
