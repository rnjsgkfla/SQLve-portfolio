"""Runs one diagnosis end to end: alert -> prompt -> Session loop with PostgresExecutor -> report v2."""
import json
import time
from datetime import datetime, timezone

from pglast import parse_sql
from pglast.visitors import Visitor

from monitoring_agent.core import prompts
from monitoring_agent.core import report as reports
from monitoring_agent.core import rewrite_handoff as handoffs
from monitoring_agent.core.evidence import tool_metadata
from monitoring_agent.core.llm import cost_usd
from monitoring_agent.core.session import Final, Session
from monitoring_agent.input import alerts
from monitoring_agent.tools import schemas
from monitoring_agent.tools.postgres import AuditLog, PostgresExecutor


class Cancelled(Exception):
    pass


class _Relations(Visitor):
    def __init__(self):
        super().__init__()
        self.names = []

    def visit_RangeVar(self, ancestors, node):
        if node.relname not in self.names:
            self.names.append(node.relname)


def sql_summary(sql):
    """Human-readable summary for progress events; the SQL text itself stays in the audit log (spec 3.3)."""
    try:
        walker = _Relations()
        walker(parse_sql(sql))
        first = sql.strip().split(None, 1)[0].upper()
        return f"{first} on {', '.join(walker.names[:4])}" if walker.names else f"{first} statement"
    except Exception:
        return "SQL statement"


def call_summary(name, args):
    """Short description of a tool call for progress events (no SQL text, no log lines)."""
    if name == "execute_sql":
        return sql_summary(args.get("sql_query") or "")
    if name == "explain_plan":
        return ("EXPLAIN ANALYZE " if args.get("analyze") is True else "EXPLAIN ") + sql_summary(args.get("sql_query") or "")
    if name == "query_metrics":
        return f"metric {args.get('metric_type')}" + (f" for {args['target']}" if args.get("target") else "")
    if name == "read_log":
        return "pg_log" + (" in a time window" if args.get("start_timestamp") else "")
    return name


def alert_text(request):
    alert = request["alert"]
    if alert["source"] == "alertmanager":
        received = alert.get("received_at") or datetime.now(timezone.utc)
        if received.tzinfo is None:
            received = received.replace(tzinfo=timezone.utc)
        return alerts.render_alertmanager(alert["alertmanager_alerts"], received)
    text = alert.get("text") or "Scheduled health check of the database."
    return alerts.render_user(text, alert.get("sql"), alert.get("severity"))


def run_diagnosis(request, target, model, *, data_dir, diagnosis_id, emit, cancelled, executor=None):
    """Returns {"report", "usage"}; raises TargetUnreachable, ModelError or Cancelled.

    executor: tools.mcp.McpExecutor to use the MCP tool server; by default a PostgresExecutor on the target.
    """
    options = request.get("options") or {}
    language = options.get("language", "en")
    max_turns = options.get("max_turns", 30)
    executor_tools = []
    if executor is None:
        executor = PostgresExecutor(target, AuditLog(data_dir / "audit" / f"{diagnosis_id}.jsonl"), executor_tools)
    executor.open()
    # Tools the tool server offers for this session (same definitions), or the ones this target configures.
    offered = getattr(executor, "offered_tools", None) or schemas.tools_for(target)

    def on_reject(rejected, turn):
        executor.audit_rejected(rejected, turn)
        emit("tool_call", {"turn": turn, "tool": "execute_sql", "summary": sql_summary(rejected.sql)})
        emit("tool_result", {"turn": turn, "ok": False, "rejected": True})

    session = Session(
        system=prompts.system_prompt(allow_explain_analyze=target.allow_explain_analyze, language=language),
        user=prompts.user_prompt(alert_text(request)),
        complete=model, max_turns=max_turns, sql_check=executor.sql_check, on_reject=on_reject,
        tools=offered)
    executor_tools.extend(session.tools)
    started = time.monotonic()
    tool_evidence = []
    observations = []  # full results, kept in memory only to build the Rewrite handoff
    try:
        while True:
            if cancelled():
                raise Cancelled()
            step = session.next_action()
            emit("progress", {"turn": session.turns, "max_turns": max_turns})
            if isinstance(step, Final):
                break
            emit("tool_call", {"turn": session.turns, "tool": step.name, "summary": call_summary(step.name, step.args)})
            result = executor.run(step.name, step.args, step.evidence_id, session.turns)
            observed_at = datetime.now(timezone.utc).isoformat()
            # Full results stay in the local transcript. Credential redaction alone
            # does not make table values, SQL literals or log lines safe to publish.
            tool_evidence.append(tool_metadata({"id": step.evidence_id, "tool": step.name,
                "observed_at": observed_at, "result": result}))
            observations.append({"id": step.evidence_id, "tool": step.name, "args": step.args,
                                 "result": result, "observed_at": observed_at})
            if step.name == "execute_sql" and result.get("status") == "success":
                session.usage.sql_executed += 1
            emit("tool_result", {"turn": session.turns, "ok": result.get("status") == "success",
                                 "rows": len(result.get("result") or []), "truncated": bool(result.get("truncated"))})
            session.receive(step.evidence_id, result)
    finally:
        executor.close()
        _save_transcript(data_dir, diagnosis_id, session)
    final_report = dict(step.report)
    final_report["completeness"] = "db_unreachable" if executor.unreachable else step.completeness
    handoff, handoff_status = rewrite_handoff(final_report, observations, target, diagnosis_id, tool_evidence)
    u = session.usage
    return {"report": final_report, "route": reports.route(final_report), "tool_evidence": tool_evidence,
            "rewrite_handoff": handoff, "rewrite_handoff_status": handoff_status, "usage": {
        "model": model.config.model, "model_calls": u.model_calls, "turns": session.turns,
        "input_tokens": u.input_tokens, "cached_input_tokens": u.cached_input_tokens,
        "output_tokens": u.output_tokens, "reasoning_tokens": u.reasoning_tokens,
        "cost_usd": cost_usd(model.config.model, u.input_tokens, u.cached_input_tokens, u.output_tokens),
        "sql_executed": u.sql_executed, "sql_rejected": u.sql_rejected, "report_rejected": u.report_rejected,
        "agent_seconds": round(time.monotonic() - started, 1)}}


def rewrite_handoff(report, observations, target, diagnosis_id, tool_evidence=()):
    """(handoff 0.1 or None, status). A handoff that cannot be built never fails the diagnosis itself.

    The handoff carries this diagnosis ({report, route, tool_evidence}) so the report built from Rewrite's
    result keeps the whole diagnosis, as a Query Check report does. Rewrite itself never reads it."""
    try:
        handoff, status = handoffs.build(report, observations, target=target, diagnosis_id=diagnosis_id)
        if handoff:
            handoff["diagnosis"] = {"report": report, "route": reports.route(report),
                                    "tool_evidence": list(tool_evidence)}
        return handoff, status
    except Exception as exc:  # the report is still valid without a handoff
        return None, {"status": "not_applicable", "reasons": ["handoff_error"],
                      "error": type(exc).__name__}


def _save_transcript(data_dir, diagnosis_id, session):
    """Full model conversation for failure analysis (local file, not returned by the API)."""
    path = data_dir / "transcripts" / f"{diagnosis_id}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"turns": session.turns, "rejected_reports": session.rejected_reports,
                                "messages": session.messages}, ensure_ascii=False, indent=1, default=str))
