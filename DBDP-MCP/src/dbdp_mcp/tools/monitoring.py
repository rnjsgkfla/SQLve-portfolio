"""Monitoring Agent tools (session purpose "incident"): query_metrics, read_log, help, execute_sql, explain_plan.

Same functions and the same checks as monitoring_agent.runner + core.session:
- tool definitions and their order: monitoring_agent.tools.schemas.tools_for(target) (byte-identical texts)
- execute_sql: the lexical guard (sql_policy.lexical_problem) and the PostgreSQL 18 parser policy
  (PostgresExecutor.sql_check) before anything runs; a rejected statement is audited and not executed
- execution, size limits, credential redaction and the audit log: PostgresExecutor.run
"""
from monitoring_agent.core.session import Rejected
from monitoring_agent.tools import schemas
from monitoring_agent.tools.postgres import AuditLog, PostgresExecutor
from monitoring_agent.tools.sql_policy import lexical_problem

REJECTED_PREFIX = "Rejected by the read-only policy, not executed: "  # the agent session's wording


class MonitoringTools:
    def __init__(self, target, audit_path, allowed=None):
        """allowed: tool names to keep (narrows the offered tools, never widens them)."""
        definitions = schemas.tools_for(target)
        if allowed is not None:
            definitions = [d for d in definitions if d["function"]["name"] in allowed]
        self.definitions = definitions
        self.executor = PostgresExecutor(target, AuditLog(audit_path), definitions)
        self.turn = 0

    def open(self):
        self.executor.open()

    def close(self):
        self.executor.close()

    def cancel(self):
        conn = self.executor.conn
        if conn is not None and not conn.closed:
            conn.cancel_safe()

    @property
    def unreachable(self):
        return self.executor.unreachable

    def call(self, name, args, call_id):
        self.turn += 1
        if name == "execute_sql":
            sql = args.get("sql_query")
            problem = lexical_problem(sql) or self.executor.sql_check(sql)
            if problem:
                self.executor.audit_rejected(Rejected(call_id, sql if isinstance(sql, str) else "", problem), self.turn)
                return {"status": "error", "error": REJECTED_PREFIX + problem}, {}
        return self.executor.run(name, args, call_id, self.turn), {}
