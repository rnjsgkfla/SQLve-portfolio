"""Monitoring -> Rewrite handoff 0.1 (DBDP-Agent#44), built by code from observed tool results only.

The model never writes this object. Every value comes from a tool result of this diagnosis, or is left out
and listed in `missing`. Nothing is guessed, reformatted or merged across queries:

- Only when the report says tuning is needed for exactly one queryid. Several queryids give no handoff
  (one diagnosis may not fold evidence of different statements into one rewrite request).
- query_text and runtime_stats come from a pg_stat_statements row with that queryid that the agent read
  with execute_sql, never from the model's tuning_target.query_text.
- sample_params come only from pg_log `execute`/`bind` entries whose statement has the same parse-tree
  fingerprint as query_text, followed by their `DETAIL: Parameters:` line. A sample is dropped when a value
  is NULL, may be cut, or the count does not match the `$n` placeholders.
- plan comes only from an explain_plan of the same statement (a generic plan for `$n` text).
- schema is not built here (null); Rewrite looks it up by keyword.
- Results whose credentials were redacted are not used: their text is no longer the original.

The output is validated with Rewrite's own MonitoringHandoff model, so it is accepted by POST /v1/rewrites.
"""
import re
from datetime import datetime, timezone

from monitoring_agent.tools.logs import _STAMP, TIME_FORMAT
from rewrite.input.handoff import MonitoringHandoff
from rewrite.tools.sql import fingerprint, parameter_count

HANDOFF_VERSION = "0.1"
STATUSES = ("ready", "incomplete", "not_applicable")

# pg_stat_statements columns, and the handoff field each fills. Several PostgreSQL versions name the time
# columns differently; an alias the agent chose is not trusted to mean the same measure.
_RUNTIME_COLUMNS = {
    "calls": ("calls",),
    "rows": ("rows",),
    "mean_ms": ("mean_exec_time", "mean_time"),
    "max_ms": ("max_exec_time", "max_time"),
    "shared_blks_hit": ("shared_blks_hit",),
    "shared_blks_read": ("shared_blks_read",),
    "temp_blks_written": ("temp_blks_written",),
    "stats_since": ("stats_since",),
}
_QUERY_COLUMNS = ("query",)
# "execute <unnamed>: SELECT ..." / "duration: 1.2 ms  execute S_1: SELECT ..." / "bind S_1: ..."
_STATEMENT = re.compile(r"\b(?:execute|bind) [^:]*: (.*)$", re.DOTALL)
_PARAMETERS = re.compile(r"DETAIL:\s+Parameters:\s*(.*)$", re.IGNORECASE | re.DOTALL)
_VALUE = re.compile(r"\$(\d+) = (NULL|'(?:[^']|'')*')(?:, |$)")


def build(report, observations, *, target, diagnosis_id, created_at=None):
    """(handoff dict or None, {"status", "reasons"}).

    report: the validated Monitoring report. observations: [{"id", "tool", "args", "result", "observed_at"}]
    in call order (full tool results, not the metadata the API returns). target: config.Target.
    """
    tuning = report.get("tuning_target") or {}
    if not tuning.get("needed"):
        return None, _status("not_applicable", "tuning_not_needed")
    queryids = tuning.get("queryids") or []
    if len(queryids) != 1:
        return None, _status("not_applicable", "multiple_queries" if queryids else "no_queryid")
    queryid = queryids[0].strip()
    if not re.fullmatch(r"-?(0|[1-9][0-9]*)", queryid):
        return None, _status("not_applicable", "invalid_queryid")

    usable = [o for o in observations
              if isinstance(o.get("result"), dict) and o["result"].get("status") == "success"
              and not o["result"].get("credentials_redacted")]
    missing, reasons = [], []

    row, row_observation = _statement_row(usable, queryid)
    query_text = row.get("query") if row else None
    if not isinstance(query_text, str) or not query_text.strip() or not _parses(query_text):
        query_text = None
        missing.append(_missing("query.query_text", "이 queryid의 pg_stat_statements 행에서 SQL 원문을 관측하지 못함"))
        reasons.append("query_text_not_observed")

    runtime = _runtime(row, row_observation) if row else None
    if runtime is None:
        missing.append(_missing("runtime_stats", "같은 행에서 누적 통계 컬럼을 모두 관측하지 못함"))

    param_count = parameter_count(query_text) if query_text else 0
    samples = _log_samples(usable, query_text, param_count) if query_text and param_count else []
    if query_text and param_count and not samples:
        missing.append(_missing("query.sample_params", "같은 문장의 pg_log 바인딩 값(DETAIL: Parameters)을 관측하지 못함"))
        reasons.append("bindings_not_observed")

    plan = _plan(usable, query_text) if query_text else None
    if plan is None:
        missing.append(_missing("plan", "같은 문장의 explain_plan 결과가 없음"))
    missing.append(_missing("schema", "모니터링 인계는 스키마를 만들지 않음; Rewrite가 조회함"))

    evidence_ids = set(tuning.get("evidence") or [])
    evidence = [{"id": e["id"], "source": e["source"], "claim": e["claim"]}
                for e in report.get("evidence") or [] if not evidence_ids or e["id"] in evidence_ids]
    handoff = {
        "handoff_version": HANDOFF_VERSION,
        "diagnosis_id": diagnosis_id,
        "created_at": _iso(created_at or datetime.now(timezone.utc)),
        "query": {"queryid": queryid, "query_text": query_text, "param_count": param_count,
                  "sample_params": samples},
        "target": {"target_id": target.target_id, "environment": target.environment,
                   "allow_explain_analyze": target.allow_explain_analyze,
                   "server_version": _server_version(usable)},
        "issue": tuning.get("issue"),
        "confidence": (report.get("primary_cause") or {}).get("confidence"),
        "reason": tuning.get("reason") or "",
        "evidence": evidence,
        "unverified": list(report.get("unverified") or []),
        "runtime_stats": runtime,
        "plan": plan,
        "schema": None,
        "missing": missing,
    }
    # The consumer's own model: anything it would reject is a bug here, not a partial handoff.
    MonitoringHandoff.model_validate(handoff)
    return handoff, _status("incomplete" if reasons else "ready", *reasons)


def _status(status, *reasons):
    return {"status": status, "reasons": list(reasons)}


def _missing(field, reason):
    return {"field": field, "reason": reason}


def _iso(value):
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _parses(sql):
    try:
        fingerprint(sql)
        return True
    except ValueError:
        return False


def _same_statement(a, b):
    try:
        return fingerprint(a) == fingerprint(b)
    except ValueError:
        return False


def _rows(result):
    columns = result.get("columns") or []
    for values in result.get("result") or []:
        if isinstance(values, (list, tuple)) and len(values) == len(columns):
            yield dict(zip(columns, values))


def _statement_row(observations, queryid):
    """The latest pg_stat_statements-like row with this queryid and its query text."""
    found = (None, None)
    for item in observations:
        if item["tool"] != "execute_sql":
            continue
        for row in _rows(item["result"]):
            if str(row.get("queryid")) == queryid and any(isinstance(row.get(c), str) for c in _QUERY_COLUMNS):
                found = (row, item)
    return found


def _runtime(row, observation):
    values = {}
    for field, columns in _RUNTIME_COLUMNS.items():
        value = next((row[c] for c in columns if row.get(c) is not None), None)
        if value is None:
            return None
        values[field] = value
    try:
        stats_since = _aware(values["stats_since"])
        observed_at = _aware(observation["observed_at"])
        runtime = {"calls": int(values["calls"]), "rows": int(values["rows"]),
                   "mean_ms": float(values["mean_ms"]), "max_ms": float(values["max_ms"]),
                   "shared_blks_hit": int(values["shared_blks_hit"]),
                   "shared_blks_read": int(values["shared_blks_read"]),
                   "temp_blks_written": int(values["temp_blks_written"]),
                   "stats_since": _iso(stats_since), "observed_at": _iso(observed_at)}
    except (TypeError, ValueError):
        return None
    return runtime if stats_since <= observed_at else None


def _aware(value):
    stamp = value if isinstance(value, datetime) else datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        raise ValueError("timestamp without time zone")
    return stamp


def _log_entries(content):
    """Lines grouped into entries: a timestamped line starts one, continuation lines join it."""
    entries = []
    for line in content.split("\n"):
        stamp = _STAMP.match(line)
        if stamp:
            entries.append({"text": line, "stamp": stamp})
        elif entries:
            entries[-1]["text"] += "\n" + line
    return entries


def _log_samples(observations, query_text, param_count):
    """Bindings of the same statement from pg_log, newest first; each sample is one complete DETAIL line."""
    samples = []
    for item in observations:
        if item["tool"] != "read_log" or not isinstance(item["result"].get("content"), str):
            continue
        entries = _log_entries(item["result"]["content"])
        for current, following in zip(entries, entries[1:]):
            if "[line cut]" in current["text"] or "[line cut]" in following["text"]:
                continue
            statement = _STATEMENT.search(current["text"])
            params = _PARAMETERS.search(following["text"])
            if not statement or not params or not _same_statement(statement.group(1).strip(), query_text):
                continue
            values = _parameter_values(params.group(1).strip(), param_count)
            if values is None:
                continue
            stamp = current["stamp"]
            if stamp.group(2) and stamp.group(2) != "UTC":
                continue  # a local-time stamp cannot be stated as an exact UTC observation time
            observed = datetime.strptime(stamp.group(1), TIME_FORMAT).replace(tzinfo=timezone.utc)
            samples.append({"values": values, "source": "pg_log", "observed_at": _iso(observed),
                            "evidence_id": item["id"]})
    unique = {}
    for sample in samples:
        unique[(tuple(sample["values"]), sample["observed_at"])] = sample
    return sorted(unique.values(), key=lambda s: s["observed_at"], reverse=True)


def _parameter_values(text, param_count):
    """['v1', 'v2'] for "$1 = 'v1', $2 = 'v2'", or None when any value is NULL, cut or out of order."""
    values, position = [], 0
    for match in _VALUE.finditer(text):
        if match.start() != position:
            return None
        position = match.end()
        number, raw = int(match.group(1)), match.group(2)
        if number != len(values) + 1 or raw == "NULL":
            return None
        value = raw[1:-1].replace("''", "'")
        if value.endswith("..."):  # log_parameter_max_length cut it; not the value that ran
            return None
        values.append(value)
    if position != len(text) or len(values) != param_count:
        return None
    return values


def _plan(observations, query_text):
    """The latest explain_plan of the same statement, as the compact node list it returned."""
    found = None
    for item in observations:
        if item["tool"] != "explain_plan":
            continue
        sql = (item.get("args") or {}).get("sql_query")
        result = item["result"]
        if not isinstance(sql, str) or not _same_statement(sql, query_text) or not result.get("nodes"):
            continue
        plan = {k: v for k, v in result.items() if k not in {"status", "note"}}
        plan.update(source="agent", evidence_id=item["id"],
                    # Same fingerprint means the same $n text, so no bound values were used.
                    params_used=None if result.get("generic_plan") else [])
        if plan["params_used"] == [] and parameter_count(query_text):
            continue
        found = plan
    return found


def _server_version(observations):
    for item in reversed(observations):
        if item["tool"] != "execute_sql":
            continue
        for row in _rows(item["result"]):
            value = row.get("server_version")
            if isinstance(value, str) and value.strip():
                return value.strip()
    return None
