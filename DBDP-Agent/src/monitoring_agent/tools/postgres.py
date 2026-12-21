"""Tool execution against the target PostgreSQL (docs/api-spec.md section 6).

- read-only role expected; the session also sets default_transaction_read_only=on
- statement_timeout 5 s, lock_timeout 1 s, application_name from the target (monitoring_agent by default)
- at most 200 rows / 32 KiB per result, with truncated=true and a hint beyond that
- every statement (also rejected ones) goes to the audit log
- passwords in any tool result are hidden before it is returned (tools/redact.py)
Result shape follows DBA-Bench ({"status","columns","result"} / {"status":"error","error"}) so the model sees
the format it was evaluated with.
"""
import json
import math
import time
from decimal import Decimal

import psycopg

from monitoring_agent.tools import plans, schemas
from monitoring_agent.tools.logs import PgLogReader
from monitoring_agent.tools.metrics import PrometheusMetrics, capabilities
from monitoring_agent.tools.redact import redact
from monitoring_agent.tools.sql_policy import parser_problem

SESSION_OPTIONS = "-c default_transaction_read_only=on -c statement_timeout=5000 -c lock_timeout=1000"


class TargetUnreachable(RuntimeError):
    """The target database cannot be reached (error code target_unreachable)."""


def _value(v):
    if isinstance(v, Decimal):
        f = float(v)
        return f if math.isfinite(f) else str(v)
    if isinstance(v, (bytes, memoryview)):
        return "\\x" + bytes(v).hex()
    return v


class AuditLog:
    """One JSON line per tool call: SQL text, decision, row count, duration (spec 6)."""

    def __init__(self, path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)

    def write(self, **record):
        record["ts"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        with self.path.open("a") as f:
            f.write(json.dumps(record, ensure_ascii=False, default=str) + "\n")


class PostgresExecutor:
    def __init__(self, target, audit, tools):
        self.target = target
        self.audit = audit
        self.tools = tools
        self.conn = None
        self.unreachable = False  # set when the connection was lost and could not be re-established
        self.metrics = PrometheusMetrics(target) if target.prometheus_url else None
        self.logs = PgLogReader(target) if target.log_dir else None

    # ---- connection ------------------------------------------------------------------------
    def _connect(self):
        return psycopg.connect(self.target.dsn(), autocommit=True, connect_timeout=5,
                               application_name=self.target.application_name("tools"), options=SESSION_OPTIONS)

    def open(self):
        try:
            self.conn = self._connect()
            with self.conn.cursor() as cur:
                cur.execute("SHOW default_transaction_read_only")
                if cur.fetchone()[0] != "on":
                    raise TargetUnreachable("session is not read-only")
        except psycopg.Error as exc:
            raise TargetUnreachable(f"cannot connect to {self.target.target_id}: {type(exc).__name__}") from exc

    def close(self):
        if self.conn is not None:
            self.conn.close()
            self.conn = None

    # ---- policy (called by the Session before a statement is executed) ----------------------
    def sql_check(self, sql):
        return parser_problem(sql, allow_explain_analyze=self.target.allow_explain_analyze)

    def audit_rejected(self, rejected, turn):
        self.audit.write(evidence_id=rejected.evidence_id, turn=turn, tool="execute_sql", sql=rejected.sql,
                         allowed=False, reason=rejected.reason)

    # ---- tools -------------------------------------------------------------------------------
    def run(self, name, args, evidence_id, turn):
        """Runs one tool; credentials in the result are hidden before anyone (model, transcript) sees it."""
        result, hidden = redact(self._run(name, args, evidence_id, turn))
        if hidden and isinstance(result, dict):
            result["credentials_redacted"] = hidden
        return result

    def _run(self, name, args, evidence_id, turn):
        offered = {t["function"]["name"] for t in self.tools}
        if name not in offered:
            return {"status": "error", "error": f"unknown tool {name}"}
        if name == "help":
            extra = {"query_metrics": capabilities(self.target)} if self.metrics else None
            return schemas.help_result(self.tools, args.get("tool_name"), extra)
        if name == "execute_sql":
            return self._execute(args["sql_query"], evidence_id, turn)
        if name == "explain_plan":
            return self._explain(args, evidence_id, turn)
        started = time.monotonic()
        if name == "query_metrics" and self.metrics:
            result = self.metrics.query(args)
        elif name == "read_log" and self.logs:
            result = self.logs.read(args)
        else:
            return {"status": "error", "error": f"{name} is not connected for this database"}
        self.audit.write(evidence_id=evidence_id, turn=turn, tool=name, args=args, status=result["status"],
                         ms=round((time.monotonic() - started) * 1000), error=result.get("error"))
        return result

    def _explain(self, args, evidence_id, turn):
        analyze = args.get("analyze") is True
        try:
            statement, generic = plans.explain_statement(
                args.get("sql_query"), analyze=analyze, allow_explain_analyze=self.target.allow_explain_analyze)
        except ValueError as exc:
            self.audit.write(evidence_id=evidence_id, turn=turn, tool="explain_plan", sql=args.get("sql_query"),
                             allowed=False, reason=str(exc))
            return {"status": "error", "error": f"Rejected, not executed: {exc}"}
        result = self._execute(statement, evidence_id, turn, tool="explain_plan")
        if result["status"] != "success":
            return result
        return plans.summarize(result["result"][0][0], analyze=analyze, generic=generic)

    def _execute(self, sql, evidence_id, turn, tool="execute_sql"):
        capped = tool == "execute_sql"  # explain_plan sizes its own summary
        started = time.monotonic()
        try:
            result = self._query(sql, capped)
        except psycopg.OperationalError as exc:
            if self.conn is not None and not self.conn.closed:
                result = {"status": "error", "error": str(exc).strip()}  # e.g. statement timeout
            else:
                try:
                    self.conn = self._connect()
                    result = self._query(sql, capped)
                except psycopg.Error as again:
                    self.unreachable = True
                    result = {"status": "error", "error": f"database connection lost: {type(again).__name__}"}
        except psycopg.Error as exc:
            result = {"status": "error", "error": str(exc).strip()}
        self.audit.write(evidence_id=evidence_id, turn=turn, tool=tool, sql=sql, allowed=True,
                         status=result["status"], rows=len(result.get("result") or []),
                         truncated=result.get("truncated", False), ms=round((time.monotonic() - started) * 1000),
                         error=result.get("error"))
        return result

    def _query(self, sql, capped=True):
        with self.conn.cursor() as cur:
            cur.execute(sql)
            if cur.description is None:
                return {"status": "success", "columns": [], "result": []}
            columns = [d.name for d in cur.description]
            rows = [[_value(v) for v in row] for row in cur.fetchmany(schemas.MAX_ROWS + 1)]
        truncated = len(rows) > schemas.MAX_ROWS
        rows = rows[: schemas.MAX_ROWS]
        while capped and rows and len(json.dumps(rows, ensure_ascii=False, default=str).encode()) > schemas.MAX_RESULT_BYTES:
            rows = rows[: len(rows) // 2] if len(rows) > 1 else []
            truncated = True
        result = {"status": "success", "columns": columns, "result": rows}
        if truncated:
            result.update(truncated=True, truncation_hint=schemas.TRUNCATION_HINT)
        return result
