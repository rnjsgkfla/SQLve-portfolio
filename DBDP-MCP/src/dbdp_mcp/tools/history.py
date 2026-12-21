"""History tools for backend Query check sessions (DBDP-MCP#39, #42): get_query_history, get_table_history.

They wrap the backend's history API (DBDP-Server#159, POST /internal/v1/tool-sessions/history/{query,table}), which
answers from what the backend collects (DBDP-Server#126: per-minute executions, lock waits every 15 seconds, table
activity every minute, statement list; kept 7 days). The session token is passed as it is, so the backend decides the
scope: the session's target and the SQL under check (and only that SQL's tables). The tools take no SQL. A query_id
shown in this session's history results may be looked at as well (DBDP-Server#164); the backend checks that.

Offered only in backend query_check sessions, after the agent's four tools. The definitions are the agent's own
(query_check.tools.schemas.HISTORY_TOOLS, DBDP-Agent#71), so the tool server and the agent offer the same text. The
Query check agent offers them to its model only when tools/list has both (DBDP-Agent#74).
The Monitoring agent does offer tools/list to its model, so incident sessions never get them.
"""
import re
from datetime import datetime, timezone

from monitoring_agent.tools.limits import MODEL_RESULT_MAX_CHARS, json_chars
from query_check.tools.schemas import HISTORY_SCOPES, HISTORY_TOOLS

from dbdp_mcp.backend import BackendUnavailable

_TIME = re.compile(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}")
_QUERY_ID = re.compile(r"-?\d{1,19}")


class WithHistory:
    """A Query check tool set plus the history tools. Everything else (context, check_digest, ...) is the inner set's."""

    def __init__(self, inner, client, token, allowed=None):
        definitions = [d for d in HISTORY_TOOLS if allowed is None or d["function"]["name"] in allowed]
        self._inner = inner
        self._client = client
        self._token = token
        self._names = {d["function"]["name"] for d in definitions}
        self.definitions = list(inner.definitions) + definitions

    def __getattr__(self, name):
        return getattr(self._inner, name)

    def open(self):
        self._inner.open()

    def close(self):
        self._inner.close()

    def cancel(self):
        self._inner.cancel()

    def call(self, name, args, call_id):
        if name in self._names:
            return history(self._client, self._token, HISTORY_SCOPES[name], args), {}
        return self._inner.call(name, args, call_id)


def history(client, token, scope, args):
    """One history call -> the tool result the model sees ({"status": "success" | "error", ...})."""
    body = {"token": token}
    keys = ("start_timestamp", "end_timestamp") + (("table",) if scope == "table" else ())
    if any(k in args and not isinstance(args[k], str) for k in keys):
        return {"status": "error", "error": f"{', '.join(keys)} must be strings"}
    asked = None
    if scope == "query" and args.get("query_id") not in (None, ""):
        asked = _query_id(args["query_id"])
        if asked is None:
            return {"status": "error", "error": "query_id must be a query id from this session's history results "
                                                "(a 64-bit integer, as a string)"}
        body["queryId"] = asked
    for key, field in (("start_timestamp", "from"), ("end_timestamp", "to")):
        if args.get(key):
            if not _TIME.fullmatch(args[key].strip()):
                return {"status": "error", "error": f"{key} must be YYYY-MM-DD HH:mm:ss (UTC)"}
            try:
                at = datetime.strptime(args[key].strip(), "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
            except ValueError:
                return {"status": "error", "error": f"{key} is not a valid time"}
            body[field] = at.isoformat().replace("+00:00", "Z")
    if scope == "table" and args.get("table"):
        body["table"] = args["table"].strip()
    try:
        status, answer = client.history(scope, body)
    except BackendUnavailable:
        return {"status": "error", "error": "the history service cannot be reached"}
    if status == 200 and isinstance(answer, dict):
        shown = answer.get("queryIds") or []
        if asked is not None and answer.get("status") != "not_collected" and asked not in shown:
            # A backend without DBDP-Server#164 ignores queryId and answers for the SQL under check (ok or no_match);
            # one with it always lists the asked id in queryIds
            return {"status": "error", "error": "the history service did not apply query_id (not supported yet); "
                                                "the answer was not that query's history"}
        data = _snake(answer)
        result = {"status": "success", "history_status": data.pop("status", None), **data}
        return fit(result)
    code = answer.get("code") if isinstance(answer, dict) else None
    if code == "TOOL_SESSION_NOT_FOUND":
        return {"status": "error", "error": "the tool session has ended"}
    message = answer.get("message") if isinstance(answer, dict) else None
    return {"status": "error", "error": message or f"the history service answered HTTP {status}"}


def _query_id(value):
    """A pg_stat_statements queryid (signed 64-bit) from a string or an integer, or None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        n = value
    elif isinstance(value, str) and _QUERY_ID.fullmatch(value.strip()):
        n = int(value.strip())
    else:
        return None
    return n if -2 ** 63 <= n < 2 ** 63 else None


def _snake(value):
    if isinstance(value, dict):
        return {re.sub(r"(?<!^)(?=[A-Z])", "_", k).lower(): _snake(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_snake(v) for v in value]
    return value


def fit(result, limit=MODEL_RESULT_MAX_CHARS):
    """Shrinks a history result to what the model sees: shorter statement texts first, then fewer intervals and list
    entries. Notes what was shortened. A result still over the limit becomes an error, as in the agent's own tools
    (query_check.tools.local._within_budget): the session would cut it in the middle of its JSON, losing whatever comes
    after the cut without saying so."""
    if json_chars(result) <= limit:
        return result
    notes = []
    for step, note in ((lambda r: _walk(r, _cut_text(200)), "statement texts cut to 200 characters"),
                       (lambda r: _walk(r, _keep_lists(5, 24)), "lists cut to the top 5, intervals to the last 24"),
                       (lambda r: _walk(r, _cut_text(80)), "statement texts cut to 80 characters"),
                       (lambda r: _walk(r, _keep_lists(3, 0)), "lists cut to the top 3, intervals dropped")):
        result = step(result)
        notes.append(note)
        if json_chars({**result, "shortened": notes}) <= limit:
            return {**result, "shortened": notes}
    return {"status": "error", "error": f"the history result is still over {limit} characters after shortening; "
                                        "ask for one table or a shorter window"}


def _walk(value, change, key=None):
    value = change(key, value)
    if isinstance(value, dict):
        return {k: _walk(v, change, k) for k, v in value.items()}
    if isinstance(value, list):
        return [_walk(v, change, key) for v in value]
    return value


def _cut_text(n):
    def change(key, value):
        if key == "query" and isinstance(value, str) and len(value) > n:
            return value[:n] + "…"
        return value
    return change


def _keep_lists(top, buckets):
    def change(key, value):
        if isinstance(value, list):
            if key == "buckets":
                return value[-buckets:] if buckets else []
            if key in ("top", "blockers", "tables"):
                return value[:top]
        return value
    return change
