"""Rewrite tools through a backend-issued MCP session (DBDP-MCP#29).

The backend issues one `rewrite` session per Rewrite request, bound to the target and the original SQL and bindings,
and passes its token in the X-Tool-Session header. This client never creates sessions and never sends the original
SQL: complete_rewrite_context plans the bound SQL, compare_rewrite takes only the candidate.

Before every call the session's check_digest (MCP initialize _meta) must equal the request_hash of the call. A session
bound to another SQL, other bindings or another target is not used; the call is reported as unavailable, like a
missing service, so Rewrite still answers with an unverified result instead of failing.
inspect is not offered in these sessions and stays on the HTTP tool client.
"""
from uuid import uuid4

from monitoring_agent.tools.mcp import McpClient, McpInvalidResponse, McpResponseTimeout, McpUnavailable
from rewrite.core.models import ContextSupplement, Verification
from rewrite.tools.clients import DependencyError, decode
from rewrite.tools.mcp_verifier import COMPARISON_TIMEOUT_SECONDS

CONTEXT_TOOL = "complete_rewrite_context"
COMPARE_TOOL = "compare_rewrite"


class McpSessionTools:
    session_bound = True   # Session.decide compares candidates through this session

    def __init__(self, settings, token, fallback, *, client_factory=None, timeout_seconds=COMPARISON_TIMEOUT_SECONDS):
        self.settings, self.token, self.fallback = settings, token, fallback
        self.client_factory, self.timeout_seconds = client_factory or McpClient, timeout_seconds
        self.client = None

    # ---- ToolClient interface ------------------------------------------------------------------
    def inspect(self, body):
        return self.fallback.inspect(body)

    def verify(self, body):
        # Without confirmed applicability Rewrite asks for an independent proof, which this session does not run.
        return self.fallback.verify(body)

    def complete_context(self, body):
        result = self._call("context", body["request_hash"], CONTEXT_TOOL,
                            {"snapshot_id": body["snapshot_id"], "missing_fields": list(body.get("missing_fields", []))})
        return decode(ContextSupplement, result.get("supplement"), "context")

    def compare(self, body):
        arguments = {"request_id": uuid4().hex, "candidate_sql": body["candidate_sql"],
                     "snapshot_id": body["snapshot_id"], "case_id": body["case_id"],
                     "allowed_relations": body["allowed_relations"]}
        result = self._call("verifier", body["request_hash"], COMPARE_TOOL, arguments, retry_timeout=True)
        return decode(Verification, result.get("verification"), "verifier")

    def comparison_budget_seconds(self):
        # Reserve time for a comparison, its timeout retry, and initialization when needed.
        requests = 2 if self.client is not None else 4
        return requests * self.timeout_seconds

    def close(self):
        if self.client is not None:
            self.client.close()
            self.client = None

    # ---- MCP -----------------------------------------------------------------------------------
    def _open(self, dependency):
        if self.client is None:
            client = self.client_factory(self.settings.mcp_url, self.token, client_name="rewrite",
                                         timeout_seconds=self.timeout_seconds)
            try:
                client.open()
            except McpUnavailable:
                raise DependencyError(dependency, f"{dependency}: tool session unavailable") from None
            except McpInvalidResponse:
                raise DependencyError(dependency, f"{dependency}: invalid MCP response", kind="invalid_response") from None
            self.client = client
        return self.client

    def _call(self, dependency, request_hash, name, arguments, *, retry_timeout=False):
        client = self._open(dependency)
        meta = client.server_meta or {}
        if meta.get("purpose") != "rewrite" or meta.get("check_digest") != request_hash:
            raise DependencyError(dependency, f"{dependency}: tool session is bound to another request")
        try:
            try:
                result, _ = client.call_tool(name, arguments)
            except McpResponseTimeout:
                if not retry_timeout:
                    raise
                # Same session and request id: the server serializes the calls and replays a finished comparison.
                result, _ = client.call_tool(name, arguments)
        except McpResponseTimeout:
            raise DependencyError(dependency, f"{dependency}: tool call timed out") from None
        except McpUnavailable:
            raise DependencyError(dependency, f"{dependency}: tool session unavailable") from None
        except McpInvalidResponse:
            raise DependencyError(dependency, f"{dependency}: invalid MCP response", kind="invalid_response") from None
        if not isinstance(result, dict) or result.get("status") != "success":
            raise DependencyError(dependency, f"{dependency}: tool failed")
        return result
