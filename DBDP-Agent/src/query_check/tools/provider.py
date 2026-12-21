"""The data the query check agent reads, as four calls scoped to the developer's SQL.

The agent depends only on this interface. LocalProvider (tools/local.py) answers it from the target database,
its Prometheus and its log directory today; an MCP-backed provider (tools/mcp.py) will answer the same calls later, with no change
to the agent (issue #3). tests/test_query_check.py::test_provider_contract is the contract both must pass.

Every call returns a dict:
  status       "success" or "error" (never raises for a data problem; the model reads the error)
  kind         plan_estimated | plan_measured | schema | previous_queries | operation_logs
               | query_history | table_history (the backend's collected history, #71; only through MCP)
  observed_at  UTC ISO time of the observation
  source       where it came from (e.g. "postgres", "postgres+prometheus+pg_log")
  data         the observation, already sized for the model (limits.MODEL_RESULT_MAX_CHARS) and redacted
  error        the reason, when status is error
Keys starting with "_" are for the server only and never reach the model:
  _raw         the full EXPLAIN JSON of a plan (kept for the report and the UI)
  _facts       values the report checks rely on (e.g. lock conflicts observed)
"""
from typing import Protocol

KINDS = ("plan_estimated", "plan_measured", "schema", "previous_queries", "operation_logs", "query_history",
         "table_history")
HISTORY_KINDS = {"query": "query_history", "table": "table_history"}


class QueryCheckProvider(Protocol):
    def open(self): ...

    def close(self): ...

    @property
    def unreachable(self) -> bool: ...

    def execution_plan(self, context, evidence_id, *, analyze=False) -> dict: ...

    def table_schema(self, context, evidence_id) -> dict: ...

    def previous_queries(self, context, evidence_id, *, limit=None) -> dict: ...

    def operation_logs(self, context, evidence_id, *, match_key=None, start_timestamp=None,
                       end_timestamp=None) -> dict: ...

    # The backend's collected history (#71): history_available says whether the tools are offered to the model.
    history_available: bool

    def history(self, context, evidence_id, scope, *, table=None, query_id=None, start_timestamp=None,
                end_timestamp=None) -> dict: ...


def history_queryids(data):
    """Every queryid a history result shows (the statement's own, lock waiters, blockers, statements on the table),
    as strings: the report may name them in impact_on_existing, as it may name get_previous_queries' queryids.
    The model sees them as strings too (queryids_as_text), so it can copy one into get_query_history's query_id."""
    found = []

    def walk(value):
        if isinstance(value, dict):
            for k, v in value.items():
                if k == "query_id" and _queryid(v):
                    found.append(_queryid(v))
                elif k == "query_ids" and isinstance(v, list):
                    found.extend(_queryid(q) for q in v if _queryid(q))
                else:
                    walk(v)
        elif isinstance(value, list):
            for v in value:
                walk(v)
    walk(data)
    return list(dict.fromkeys(found))


def queryids_as_text(value):
    """The history result with every query_id and query_ids entry as a string: a 64-bit queryid written as a
    number is easy to get wrong when copied, and get_previous_queries already shows queryid as text."""
    if isinstance(value, dict):
        return {k: (_queryid(v) or v if k == "query_id" else
                    [_queryid(q) or q for q in v] if k == "query_ids" and isinstance(v, list) else
                    queryids_as_text(v)) for k, v in value.items()}
    if isinstance(value, list):
        return [queryids_as_text(v) for v in value]
    return value


def _queryid(value):
    if isinstance(value, int) and not isinstance(value, bool):
        return str(value)
    if isinstance(value, str) and value.strip().lstrip("-").isdigit():
        return value.strip()
    return None


def visible(result):
    """The part of a provider result the model may see."""
    return {k: v for k, v in result.items() if not k.startswith("_")}
