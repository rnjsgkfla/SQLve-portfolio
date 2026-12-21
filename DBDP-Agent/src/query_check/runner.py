"""Runs one query check end to end: input -> baseline collection -> Session loop over the four tools -> DBA report,
and the rewrite request when a rewrite is recommended (same role as monitoring_agent.runner).

A DBA report is produced in every case except cancellation. When the target cannot be reached, the database is lost
during the check, the model fails or gives no valid report, or something unexpected breaks, the result carries an
`error` (the API then answers status failed) and the report is built from what was really collected: a step that ran
is reported as it ran, only steps that never started are not_run.
"""
import copy
import json
import time
from datetime import datetime, timezone

from monitoring_agent.core.llm import ModelError, cost_usd
from monitoring_agent.tools.postgres import TargetUnreachable
from query_check.core import prompts
from query_check.core import report as reports
from query_check.core.session import Final, Session
from query_check.input.sql import inspect_input
from query_check.tools import schemas
from query_check.tools.provider import visible

LABELS = {"table_schema": "테이블 스키마", "estimated_plan": "예상 실행계획", "measured_plan": "실측 실행계획",
          "previous_queries": "이전 쿼리문", "operation_logs": "운영 로그"}
# When several failures happen together, the first in this order is the reported code; all are listed in causes.
FAILURE_ORDER = ("target_unreachable", "db_unreachable", "model_error", "invalid_report", "internal_error")
MEASURE_ATTEMPTS = 2  # a failed staging measurement is tried at most once more
MEASURE_ONCE_NOTE = ("The SQL is executed at most once per check; this is the result of that execution, "
                     "not a new one.")


class Cancelled(Exception):
    pass


def baseline_calls(target, context):
    """Collected by code before the model starts (outside the turn budget): (label, tool, args)."""
    calls = [("table_schema", "get_table_schema", {}), ("estimated_plan", "get_execution_plan", {"analyze": False})]
    if target.allow_explain_analyze and context["plan_parameters"] != "generic":
        calls.append(("measured_plan", "get_execution_plan", {"analyze": True}))
    calls += [("previous_queries", "get_previous_queries", {}), ("operation_logs", "get_operation_logs", {})]
    return calls


def call_summary(name, args):
    """Short description of a tool call for progress events."""
    return name + (" analyze" if args.get("analyze") is True else "") + (
        f" match_key={args['match_key']}" if args.get("match_key") else "") + (
        f" table={args['table']}" if isinstance(args.get("table"), str) else "")


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _error(failures):
    """failures: [(code, message, retryable)] -> the result's error object, or None."""
    if not failures:
        return None
    ordered = sorted(failures, key=lambda f: FAILURE_ORDER.index(f[0]) if f[0] in FAILURE_ORDER else len(FAILURE_ORDER))
    return {"code": ordered[0][0], "message": "; ".join(f"{c}: {m}" for c, m, _ in ordered),
            "retryable": all(r for _, _, r in ordered), "causes": [c for c, _, _ in ordered]}


def latency_target(request, default_ms):
    """(target ms, source): the request's latency_target_ms, else the server default (QUERY_CHECK_LATENCY_TARGET_MS)."""
    if request.get("latency_target_ms"):
        return request["latency_target_ms"], "request"
    return default_ms, "default"


def build_result(*, check_id, request, target, context, judgement, completeness, baseline, results, observed_at,
                 latency=(reports.DEFAULT_LATENCY_TARGET_MS, "default"), session=None, model_name=None, started=None,
                 failures=(), notes=()):
    """{"dba_report", "rewrite_request", "usage", "error"}: the DBA report always, the rewrite request only when the
    conclusion is rewrite_recommended. baseline: [(evidence_id, label, result)] for every planned baseline call
    (status not_run for calls that never started); results: evidence id -> result of every call that ran."""
    report = dict(judgement)
    failed = [f"{LABELS.get(label, label)} " + ("수집하지 못함" if r.get("status") == "not_run" else "수집 실패")
              + (f": {r['error']}" if r.get("error") and r.get("status") != "not_run" else "")
              for _, label, r in baseline if r.get("status") != "success"]
    report["unverified"] = list(dict.fromkeys(report["unverified"] + failed + list(notes)))
    observed = {eid: r for eid, _, r in baseline}
    observed.update(results)
    plans = {r["kind"].removeprefix("plan_"): {"summary": r["data"], "raw": r.get("_raw")}
             for r in observed.values() if r.get("status") == "success" and r.get("kind", "").startswith("plan_")}
    # query_cost is the code's, from everything measured in the check (the model's report has none).
    report["query_cost"] = reports.cost_verdict(observed, *latency)
    error = _error(failures)
    if error:
        completeness = error["code"]
    conclusion, reasons = reports.conclude(report, completeness, list(observed.values()),
                                           parameters_complete=context["plan_parameters"] != "generic")
    dba_report = {
        "conclusion": conclusion,
        "conclusion_reasons": reasons,
        **report,
        "observations": reports.observations({label: r for _, label, r in baseline}),
        "sql": context["sql"], "parameters": context["parameters"], "intent": request["intent"],
        "tables": context["tables"], "target_id": target.target_id, "observed_at": observed_at,
        "measurement": "measured" if "measured" in plans else "estimated_only", "plans": plans,
        "collection": [{"id": eid, "item": label, "status": r.get("status"), "source": r.get("source"),
                        "observed_at": r.get("observed_at"), "error": r.get("error")} for eid, label, r in baseline],
        "completeness": completeness,
    }
    if "estimated" in plans:
        estimated = next(r for r in reversed(observed.values())
                         if r.get("kind") == "plan_estimated" and r.get("status") == "success")
        identity = (estimated.get("_facts") or {}).get("plan_identity")
        if isinstance(identity, dict):
            dba_report["plan_identity"] = identity
    # The rewrite agent judges on the agent's own (MCP) times, so its input is taken before the shown time changes.
    rewrite = (reports.rewrite_request(check_id, target.target_id, observed_at, context, copy.deepcopy(dba_report))
               if conclusion == "rewrite_recommended" else None)
    # The shown execution time is the backend's when it sent one; the grade above stays the agent's (issue #57).
    reports.apply_backend_measurement(dba_report, reports.backend_measurement(request))
    u = session.usage if session else None
    model_name = model_name or "none"
    return {
        "dba_report": dba_report,
        "rewrite_request": rewrite,
        "usage": {"model": model_name, "model_calls": u.model_calls if u else 0, "turns": session.turns if session else 0,
                  "input_tokens": u.input_tokens if u else 0, "cached_input_tokens": u.cached_input_tokens if u else 0,
                  "output_tokens": u.output_tokens if u else 0, "reasoning_tokens": u.reasoning_tokens if u else 0,
                  "cost_usd": cost_usd(model_name, u.input_tokens, u.cached_input_tokens, u.output_tokens) if u else 0.0,
                  "tool_calls": len(results), "report_rejected": u.report_rejected if u else 0,
                  "agent_seconds": round(time.monotonic() - started, 1) if started else 0.0,
                  # whether the model was offered the history tools in this check (#78)
                  "history_tools": bool(session) and any(t["function"]["name"] in schemas.HISTORY_SCOPES
                                                         for t in session.tools)},
        "error": error,
    }


def failure_result(request, target, check_id, code, message, *, retryable,
                   default_target_ms=reports.DEFAULT_LATENCY_TARGET_MS):
    """DBA report for a check that broke before anything was collected (every baseline call not_run)."""
    context = inspect_input(request["sql"], request.get("parameters"))
    reason = f"점검을 수행하지 못함 ({code}): {message}"
    baseline = [(f"q{i}", label, {"status": "not_run"})
                for i, (label, _, _) in enumerate(baseline_calls(target, context), start=1)]
    return build_result(check_id=check_id, request=request, target=target, context=context,
                        judgement=reports.fallback_report(reason), completeness=code, baseline=baseline,
                        results={}, observed_at=_now(), latency=latency_target(request, default_target_ms),
                        failures=[(code, message, retryable)])


def run_query_check(request, target, model, provider, *, check_id, data_dir, emit, cancelled,
                    default_target_ms=reports.DEFAULT_LATENCY_TARGET_MS):
    """Returns {"dba_report", "rewrite_request", "usage", "error"}; raises only Cancelled.

    request: {"sql", "intent", "parameters", "latency_target_ms" (optional), "options"};
    provider: tools.provider.QueryCheckProvider.
    """
    latency = latency_target(request, default_target_ms)
    options = request.get("options") or {}
    max_turns = options.get("max_turns", 10)
    context = inspect_input(request["sql"], request.get("parameters"))
    context["latency_target_ms"] = latency[0]  # the provider stretches the measurement limit to see it exceeded
    planned = baseline_calls(target, context)
    started = time.monotonic()
    results = {}           # evidence id -> full provider result, for every call that ran
    measured = {}          # the one execution of the SQL in this check: {"id": evidence id, "attempts": n}
    session, failures, notes = None, [], []

    def run(evidence_id, name, args, turn):
        emit("tool_call", {"turn": turn, "tool": name, "summary": call_summary(name, args)})
        if name == "get_execution_plan" and args.get("analyze") is True and "id" in measured:
            # Running the SQL again would load the staging database and repeat the same measurement.
            result = {**results[measured["id"]], "reused_from": measured["id"], "note": MEASURE_ONCE_NOTE}
        else:
            result = schemas.call(provider, context, name, args, evidence_id)
            if name == "get_execution_plan" and args.get("analyze") is True and result.get("kind") == "plan_measured":
                # A failed attempt (e.g. a lock timeout before the SQL ran) may be tried again once; a success,
                # or a second failure, is the check's one measurement.
                measured["attempts"] = measured.get("attempts", 0) + 1
                if result.get("status") == "success" or measured["attempts"] >= MEASURE_ATTEMPTS:
                    measured["id"] = evidence_id
        results[evidence_id] = result
        if session is not None and result.get("kind") == "plan_measured" and result.get("status") == "success" \
                and "reused_from" not in result:
            # A measurement the baseline did not get (it failed there) changes the code's query_cost: the report is
            # checked against the same verdict the final result carries, and the model is told.
            cost = reports.cost_verdict(results, *latency)
            if cost["status"] != session.cost["status"]:
                session.cost = cost
                result = {**result, "query_cost_now": {"status": cost["status"], "reason": cost["reason"],
                                                       "note": "decided by code from this measurement; the report "
                                                               "must use it"}}
        emit("tool_result", {"turn": turn, "ok": result.get("status") == "success", "tool": name})
        return result

    try:
        provider.open()
    except TargetUnreachable as exc:  # ToolSessionMismatch too: nothing was called, retrying cannot help
        return failure_result(request, target, check_id, "target_unreachable", str(exc),
                              retryable=getattr(exc, "retryable", True), default_target_ms=default_target_ms)
    observed_at = _now()
    baseline, judgement, completeness = [], None, "complete"
    try:
        try:
            # 1. Baseline, collected by code.
            for index, (label, name, args) in enumerate(planned, start=1):
                if cancelled():
                    raise Cancelled()
                baseline.append((f"q{index}", label, run(f"q{index}", name, args, 0)))
            issued = {eid: {"kind": r["kind"], "facts": r.get("_facts") or {}} for eid, _, r in baseline
                      if r.get("status") == "success"}
            cost = reports.cost_verdict({eid: r for eid, _, r in baseline}, *latency)

            # 2. The model judges and may call the same four tools.
            # options.history_tools=false leaves them out, so the check is the same as one without them (#78).
            history = (bool(getattr(provider, "history_available", False))
                       and options.get("history_tools", True) is not False)
            session = Session(
                system=prompts.system_prompt(allow_explain_analyze=target.allow_explain_analyze,
                                             language=options.get("language", "ko"), history=history),
                user=prompts.user_prompt(request["intent"], context,
                                         [(eid, label, visible(r)) for eid, label, r in baseline], cost),
                complete=model, max_turns=max_turns, cost=cost, issued=issued,
                tools=schemas.tools_for(history))
            while True:
                if cancelled():
                    raise Cancelled()
                step = session.next_action()
                if cancelled():  # asked while the model was answering: a cancelled check has no report
                    raise Cancelled()
                emit("progress", {"turn": session.turns, "max_turns": max_turns})
                if isinstance(step, Final):
                    break
                session.receive(step.evidence_id, run(step.evidence_id, step.name, step.args, session.turns))
            judgement, completeness = step.report, step.completeness
            if completeness == "invalid_report":
                failures.append(("invalid_report", "the model gave no valid report", True))
        except Cancelled:
            raise
        except ModelError as exc:
            # The collected evidence and the code's observations still go to the DBA.
            judgement = reports.fallback_report(f"LLM 호출 실패로 판단하지 못함: {exc}")
            failures.append(("model_error", str(exc), True))
        except Exception as exc:  # a bug: report what really ran, and fail the check
            judgement = reports.fallback_report(f"예상하지 못한 오류로 점검이 중단됨: {type(exc).__name__}: {exc}")
            failures.append(("internal_error", f"{type(exc).__name__}: {exc}", False))
    finally:
        try:
            provider.close()
        except Exception:
            pass
        try:
            _save_transcript(data_dir, check_id, session, results)
        except Exception as exc:  # the report must not be lost because the local record could not be written
            notes.append(f"점검 기록(transcript) 저장 실패: {type(exc).__name__}")

    if cancelled():  # asked during the last call: cancelled, not done
        raise Cancelled()
    if provider.unreachable:
        failures.append(("db_unreachable", "the connection to the target was lost during the check", True))
    done = {eid for eid, _, _ in baseline}
    baseline += [(f"q{i}", label, {"status": "not_run"})
                 for i, (label, _, _) in enumerate(planned, start=1) if f"q{i}" not in done]
    return build_result(check_id=check_id, request=request, target=target, context=context, judgement=judgement,
                        completeness=completeness, baseline=baseline, results=results, observed_at=observed_at,
                        latency=latency, session=session, model_name=model.config.model, started=started,
                        failures=failures, notes=notes)


def _save_transcript(data_dir, check_id, session, results):
    """Full conversation and raw results for failure analysis (local file, not returned by the API)."""
    path = data_dir / "transcripts" / f"{check_id}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"turns": session.turns if session else 0,
                                "rejected_reports": session.rejected_reports if session else [],
                                "messages": session.messages if session else [], "results": results},
                               ensure_ascii=False, indent=1, default=str))
