"""Query check Agent tools (session purpose "query_check"): get_execution_plan, get_table_schema,
get_previous_queries, get_operation_logs.

The SQL under check is bound to the session (check = {sql, parameters, latency_target_ms}); the tools take no SQL.
Same functions as the Query check Agent's LocalProvider path:
- check context: query_check.input.sql.inspect_input (the Query check API's 400 rules)
- calls and argument checks: query_check.tools.schemas.call on a LocalProvider
- private values (keys starting with "_") never reach the model: _raw -> meta.raw_plan, _facts -> meta.facts
The SQL is measured (EXPLAIN ANALYZE, staging only) at most once per session, as in query_check.runner: a failed
attempt may be tried once more, later analyze=true calls return the same measurement with reused_from.
"""
from query_check.core.report import DEFAULT_LATENCY_TARGET_MS
from query_check.input.binding import check_digest
from query_check.input.sql import inspect_input
from query_check.runner import MEASURE_ATTEMPTS, MEASURE_ONCE_NOTE
from query_check.tools import schemas
from query_check.tools.local import LocalProvider
from query_check.tools.provider import visible


class QueryCheckTools:
    def __init__(self, target, audit_path, check, allowed=None):
        """check: {"sql", "parameters", "latency_target_ms"}; raises query_check.input.sql.InvalidInput."""
        context = inspect_input(check.get("sql"), check.get("parameters"))
        context["latency_target_ms"] = check.get("latency_target_ms") or DEFAULT_LATENCY_TARGET_MS
        self.context = context
        # The check this session is bound to, as the agent computes it from its request (effective latency target).
        self.check_digest = check_digest(target.target_id, check.get("sql"), check.get("parameters"),
                                         context["latency_target_ms"])
        definitions = list(schemas.TOOLS)
        if allowed is not None:
            definitions = [d for d in definitions if d["function"]["name"] in allowed]
        self.definitions = definitions
        self.provider = LocalProvider(target, audit_path)
        self.measured = {}   # {"id": call id of the one measurement, "attempts": n}
        self.results = {}    # call id -> full provider result

    def open(self):
        self.provider.open()

    def close(self):
        self.provider.close()

    def cancel(self):
        conn = self.provider.executor.conn
        if conn is not None and not conn.closed:
            conn.cancel_safe()

    @property
    def unreachable(self):
        return self.provider.unreachable

    def call(self, name, args, call_id):
        measuring = name == "get_execution_plan" and args.get("analyze") is True
        if measuring and "id" in self.measured:
            # Running the SQL again would load the staging database and repeat the same measurement.
            result = {**self.results[self.measured["id"]], "reused_from": self.measured["id"],
                      "note": MEASURE_ONCE_NOTE}
        else:
            result = schemas.call(self.provider, self.context, name, args, call_id)
            if measuring and result.get("kind") == "plan_measured":
                self.measured["attempts"] = self.measured.get("attempts", 0) + 1
                if result.get("status") == "success" or self.measured["attempts"] >= MEASURE_ATTEMPTS:
                    self.measured["id"] = call_id
        self.results[call_id] = result
        meta = {}
        if "_raw" in result:
            meta["raw_plan"] = result["_raw"]
        if "_facts" in result:
            meta["facts"] = result["_facts"]
        return visible(result), meta
