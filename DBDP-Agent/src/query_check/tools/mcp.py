"""McpProvider: the four query check calls answered by the MCP tool server (DBDP-MCP), issue #3/#18.

The SQL under check is bound to the tool session by whoever issued it (the backend, with the same sql, parameters and
latency target as the check request), so the calls send no SQL. open() checks that binding: the tool server's
check_digest (initialize _meta) must equal the digest of this request (query_check/input/binding.py), else the check
ends before any call (ToolSessionMismatch, target_unreachable with retryable false). The tool server runs this repository's LocalProvider
and returns the visible result plus, in _meta, the values only the agent uses; they are restored here to the private
keys the runner and the report rules read (_raw, _facts). tests/test_query_check.py::test_mcp_provider_* hold it to
the same contract as LocalProvider.
"""
from datetime import datetime, timezone

from monitoring_agent.tools.mcp import McpSessionEnded, McpUnavailable, ToolSessionMismatch
from monitoring_agent.tools.postgres import TargetUnreachable
from query_check.tools.provider import HISTORY_KINDS, history_queryids, queryids_as_text
from query_check.tools.schemas import HISTORY_SCOPES


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


class McpProvider:
    def __init__(self, client, *, check_digest):
        """check_digest: binding.check_digest() of the request (target_id, sql, parameters, effective latency target)."""
        self.client = client
        self.check_digest = check_digest
        self._unreachable = False
        self.history_available = False   # set by open(): the tool server offers the history tools

    def open(self):
        try:
            self.client.open()
        except McpUnavailable as exc:
            raise TargetUnreachable(f"tool server: {exc}") from exc
        meta = self.client.server_meta
        problem = None
        if meta.get("purpose") != "query_check":
            problem = f"the tool session is for {meta.get('purpose') or 'an unstated purpose'}, not a query check"
        elif meta.get("check_digest") != self.check_digest:
            problem = ("the tool session is bound to a different check (target, sql, parameters or latency target "
                       "differ from this request)")
        if problem:
            self.client.close()
            raise ToolSessionMismatch(problem)
        # Only backend query_check sessions have the history tools (DBDP-MCP#39); the backend may also narrow them.
        try:
            offered = {t["function"]["name"] for t in self.client.list_tools()}
        except (McpUnavailable, McpSessionEnded, KeyError, TypeError):
            offered = set()
        self.history_available = set(HISTORY_SCOPES) <= offered

    def close(self):
        self.client.close()

    @property
    def unreachable(self):
        return self._unreachable

    def _call(self, kind, name, args):
        try:
            structured, meta = self.client.call_tool(name, args)
        except McpSessionEnded:
            self._unreachable = True
            return {"status": "error", "kind": kind, "observed_at": _now(),
                    "error": "database connection lost: the tool session has ended"}
        except McpUnavailable as exc:
            self._unreachable = True
            return {"status": "error", "kind": kind, "observed_at": _now(), "error": f"database connection lost: {exc}"}
        result = dict(structured)
        if str(result.get("error", "")).startswith("database connection lost"):
            self._unreachable = True
        if "raw_plan" in meta:
            result["_raw"] = meta["raw_plan"]
        if "facts" in meta:
            result["_facts"] = meta["facts"]
        if meta.get("call_id"):
            result["_mcp_call_id"] = meta["call_id"]
        return result

    def execution_plan(self, context, evidence_id, *, analyze=False):
        return self._call("plan_measured" if analyze else "plan_estimated", "get_execution_plan", {"analyze": analyze})

    def table_schema(self, context, evidence_id):
        return self._call("schema", "get_table_schema", {})

    def previous_queries(self, context, evidence_id, *, limit=None):
        return self._call("previous_queries", "get_previous_queries", {} if limit is None else {"limit": limit})

    def operation_logs(self, context, evidence_id, *, match_key=None, start_timestamp=None, end_timestamp=None):
        args = {k: v for k, v in (("match_key", match_key), ("start_timestamp", start_timestamp),
                                  ("end_timestamp", end_timestamp)) if v is not None}
        return self._call("operation_logs", "get_operation_logs", args)

    def history(self, context, evidence_id, scope, *, table=None, query_id=None, start_timestamp=None,
                end_timestamp=None):
        """The tool server answers history flat ({"status", "history_status", ...}, the backend's fields in snake
        case); here it gets the provider shape (kind, observed_at, data) and the queryids it shows as facts."""
        kind = HISTORY_KINDS[scope]
        name = next(n for n, s in HISTORY_SCOPES.items() if s == scope)
        args = {k: v for k, v in (("table", table), ("query_id", query_id), ("start_timestamp", start_timestamp),
                                  ("end_timestamp", end_timestamp)) if v is not None}
        result = self._call(kind, name, args)
        if result.get("status") != "success" or "data" in result:
            return {**result, "kind": kind, "observed_at": result.get("observed_at") or _now()}
        data = queryids_as_text({k: v for k, v in result.items() if k != "status" and not k.startswith("_")})
        shown = {"status": "success", "kind": kind, "observed_at": _now(), "source": "backend history", "data": data,
                 "_facts": {"queryids": history_queryids(data)}}
        if result.get("_mcp_call_id"):
            shown["_mcp_call_id"] = result["_mcp_call_id"]
        return shown
