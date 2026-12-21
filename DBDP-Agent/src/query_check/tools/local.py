"""LocalProvider: the four query check calls answered without MCP (issue #3: "API now, MCP later").

Reuses monitoring_agent as a library, without changing it:
- PostgresExecutor: read-only session (statement_timeout 5 s, lock_timeout 1 s), audit log, SQL policy check.
  The one staging measurement (EXPLAIN ANALYZE) runs on its own read-only connection with a longer statement
  timeout (MEASURE_TIMEOUT_MS), one at a time per target, and a timeout is a measured result, not an error.
- tools.plans: EXPLAIN statement building and the compact node summary
- tools.metrics / tools.logs: Prometheus series and PostgreSQL server log, when the target configures them
- tools.redact: passwords hidden before anything reaches the model or the transcript
New here: the schema lookup, the pg_stat_statements matching (same statement / statements on the same tables) and
the plan signals. Every SQL text is fixed by this module; the model never sends SQL.
"""
import re
import threading
import time
from datetime import datetime, timezone

import psycopg

from pglast import ast, parse_sql
from pglast.parser import fingerprint

from monitoring_agent.tools import plans
from monitoring_agent.tools.limits import MODEL_RESULT_MAX_CHARS, json_chars
from monitoring_agent.tools.postgres import AuditLog, PostgresExecutor, _value
from monitoring_agent.tools.redact import redact
from query_check.input.sql import tables_of
from query_check.tools.provider import HISTORY_KINDS
from query_check.tools.signals import plan_signals
from rewrite.tools.sql import request_hash

BUDGET = MODEL_RESULT_MAX_CHARS - 800  # room for status, kind, source and the agent's "Evidence <id>:" frame
STATEMENT_SCAN = 500                    # pg_stat_statements rows examined (top by total execution time)
RELATED_LIMIT = 5   # existing statements shown by default, by calls (a DBA report names a few, not every one)
MAX_RELATED_LIMIT = 20  # the most the model may ask for (get_previous_queries limit)
# Settings that decide whether a sort or hash fits in memory, the scan costs and parallelism of a plan: shown with
# every execution plan, so that a spill or a sequential scan can be read against them (#71, pg_settings on the plan
# tool, not a tool of its own). A fixed list: the model does not choose which settings are read.
# Read from the agent's own read-only session, so a value given only to the application's role or database is unseen.
SETTINGS_NOTE = ("values of the agent's read-only session; a value set by ALTER ROLE or ALTER DATABASE for the "
                 "application's role is not seen: when a conclusion rests on one, list that in unverified")
PLAN_SETTINGS = ("work_mem", "hash_mem_multiplier", "maintenance_work_mem", "shared_buffers", "effective_cache_size",
                 "random_page_cost", "seq_page_cost", "max_parallel_workers_per_gather", "jit")
DDL_LIMIT = 5
QUERY_TEXT_CHARS = 300
LOG_LINES_PER_TABLE = 20
LOG_TABLES = 3
INTERNAL_ROW_LIMIT = 1000   # rows kept per internal read (every one has its own LIMIT below this)
LOCK_ROWS = 50               # lock rows shown (the counts cover every lock)
DEPENDENT_DEPTH = 10        # levels of views and partitions followed to the tables a SELECT locks
DEPENDENT_ROWS = 20_000     # dependent relations read at most (pages of INTERNAL_ROW_LIMIT); more = not observed
MEASURE_TIMEOUT_MS = 60_000  # default statement timeout of the staging measurement (QUERY_CHECK_MEASURE_TIMEOUT_MS)
MAX_MEASURE_TIMEOUT_MS = 600_000  # a long latency target stretches the limit up to this (one run per check)
TARGET_MARGIN = 1.2               # the limit is at least this much over the target, to see it exceeded
_MEASURE_LOCKS = {}          # target id -> lock: one EXPLAIN ANALYZE at a time per target (lookups stay concurrent)
_MEASURE_LOCKS_GUARD = threading.Lock()


def measure_lock(target_id):
    with _MEASURE_LOCKS_GUARD:
        return _MEASURE_LOCKS.setdefault(target_id, threading.Lock())


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _literal(text):
    if "\x00" in text:
        raise ValueError("NUL in identifier")
    return "'" + text.replace("'", "''") + "'"


def _quoted(identifier):
    return '"' + identifier.replace('"', '""') + '"'


def _fingerprint(sql):
    try:
        return fingerprint(sql)
    except Exception:
        return None


def _is_explain(sql):
    """True for EXPLAIN statements, recorded by pg_stat_statements as utility statements (track_utility, on by
    default): this agent's own plans, the monitoring agent's explain_plan, a developer's manual EXPLAIN."""
    try:
        return isinstance(parse_sql(sql)[0].stmt, ast.ExplainStmt)
    except Exception:
        return False


_DML = (ast.SelectStmt, ast.InsertStmt, ast.UpdateStmt, ast.DeleteStmt, ast.MergeStmt)


def _is_ddl(sql):
    """True for schema changes and other utility statements (ALTER TABLE, CREATE INDEX, VACUUM ...): on the same
    tables they matter as lock risk (most take strong locks), not as workload competing with the SQL."""
    try:
        return not isinstance(parse_sql(sql)[0].stmt, _DML)
    except Exception:
        return False


def _same_table(a, b):
    """Unqualified names match any schema (pg_stat_statements texts do not resolve search_path)."""
    return a["name"] == b["name"] and (not a["schema"] or not b["schema"] or a["schema"] == b["schema"])


def _rows_by_name(rows, key):
    """relname -> estimated rows for the estimated SEQ_SCAN_LARGE signal. A plan names a scanned table without its
    schema, so a name found in two schemas maps to None (no size-based signal) rather than to the wrong table."""
    sizes = {}
    for r in rows:
        sizes[r["name"]] = None if r["name"] in sizes else r[key]
    return sizes


class _Failed(Exception):
    pass


class _Rows(list):
    """Rows of an internal read; truncated when the read hit INTERNAL_ROW_LIMIT."""
    truncated = False


class _Executor(PostgresExecutor):
    """PostgresExecutor whose internal reads (not the model's execute_sql, which this agent never offers) keep up to
    INTERNAL_ROW_LIMIT rows: the base class keeps 200 even when the byte cap is off, which silently cut the
    pg_stat_statements scan (STATEMENT_SCAN) at 200."""

    def _query(self, sql, capped=True):
        if capped:
            return super()._query(sql, capped)
        with self.conn.cursor() as cur:
            cur.execute(sql)
            if cur.description is None:
                return {"status": "success", "columns": [], "result": []}
            columns = [d.name for d in cur.description]
            rows = [[_value(v) for v in row] for row in cur.fetchmany(INTERNAL_ROW_LIMIT + 1)]
        result = {"status": "success", "columns": columns, "result": rows[:INTERNAL_ROW_LIMIT]}
        if len(rows) > INTERNAL_ROW_LIMIT:
            result["truncated"] = True
        return result


class LocalProvider:
    def __init__(self, target, audit_path, executor=None, measure_timeout_ms=MEASURE_TIMEOUT_MS):
        self.target = target
        self.executor = executor or _Executor(target, AuditLog(audit_path), [])
        self.measure_timeout_ms = measure_timeout_ms
        self.oids = None          # resolved table oids of the input SQL (None = not looked up yet)
        self.table_rows = {}      # relname -> reltuples, for the estimated SEQ_SCAN_LARGE signal
        self.statements = None    # pg_stat_statements rows, fetched once
        self.settings = None      # PLAN_SETTINGS of the target, fetched once

    # ---- lifecycle -------------------------------------------------------------------------------
    def open(self):
        self.executor.open()

    def close(self):
        self.executor.close()

    @property
    def unreachable(self):
        return self.executor.unreachable

    # ---- helpers ---------------------------------------------------------------------------------
    def _rows(self, sql, evidence_id, tool="query_check"):
        problem = self.executor.sql_check(sql)
        if problem:
            raise _Failed(f"rejected by the read-only policy: {problem}")
        result = self.executor._execute(sql, evidence_id, 0, tool=tool)  # audited, not size-capped
        if result["status"] != "success":
            raise _Failed(result["error"])
        rows = _Rows(dict(zip(result["columns"], row)) for row in result["result"])
        rows.truncated = bool(result.get("truncated"))
        return rows

    def _all_rows(self, sql, evidence_id, max_rows):
        """Every row of sql (ordered, without LIMIT), read in pages of INTERNAL_ROW_LIMIT up to max_rows; truncated
        when more rows remain. One page would silently stop at INTERNAL_ROW_LIMIT (a table with 1,001 partitions)."""
        rows, offset = _Rows(), 0
        while True:
            page = self._rows(f"{sql} LIMIT {INTERNAL_ROW_LIMIT} OFFSET {offset}", evidence_id)
            rows.extend(page)
            offset += len(page)
            if len(page) < INTERNAL_ROW_LIMIT:
                return rows
            if offset >= max_rows:
                rows.truncated = True
                return rows

    def _done(self, kind, data, source="postgres", **private):
        data, hidden = redact(data)
        result = {"status": "success", "kind": kind, "observed_at": _now(), "source": source, "data": data}
        if hidden:
            result["credentials_redacted"] = hidden
        result.update({"_" + k: v for k, v in private.items()})
        return result

    @staticmethod
    def _error(kind, reason):
        return {"status": "error", "kind": kind, "observed_at": _now(), "error": str(reason)}

    def _names(self, context):
        return [(_quoted(t["schema"]) + "." if t["schema"] else "") + _quoted(t["name"]) for t in context["tables"]]

    def _resolve(self, context, evidence_id):
        """Table oids from the catalog only. to_regclass and pg_class reads take no lock on the tables, so this
        works while a lock on them is held or awaited (the case operation_logs must still report)."""
        if self.oids is None:
            try:
                rows = self._rows("SELECT c.oid::bigint AS oid, c.relname AS name, c.reltuples::bigint AS rows "
                                  "FROM pg_class c WHERE c.oid IN ("
                                  + ", ".join(f"to_regclass({_literal(n)})" for n in self._names(context)) + ")",
                                  evidence_id)
            except (_Failed, ValueError):
                rows = []
            self.oids = [r["oid"] for r in rows]
            self.table_rows = _rows_by_name(rows, "rows")
        return self.oids

    # ---- history (#71) ------------------------------------------------------------------------------
    history_available = False   # the backend collects it; a target read directly has none

    def history(self, context, evidence_id, scope, **args):
        return self._error(HISTORY_KINDS[scope], "collected history is kept by the backend and is available only in "
                                                 "a backend tool session")

    # ---- 1. execution plan -------------------------------------------------------------------------
    def _plan_identity(self, context, evidence_id, generic):
        """Confirm only ordinary tables present in both the catalog lookup and verbose plan."""
        facts = {"request_hash": request_hash(self.target.target_id, context["sql"], context["parameters"]),
                 "server_version": self.executor.conn.info.parameter_status("server_version"), "relations": []}
        if generic or not context["tables"]:
            return facts
        names = ", ".join(f"(to_regclass({_literal(n)}))" for n in self._names(context))
        try:
            rows = self._rows("SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind, "
                              "c.relhassubclass AS has_children, c.relpersistence AS persistence "
                              f"FROM (VALUES {names}) AS requested(oid) "
                              "JOIN pg_class c ON c.oid = requested.oid "
                              "JOIN pg_namespace n ON n.oid = c.relnamespace", evidence_id)
        except (_Failed, ValueError):
            return facts
        if rows.truncated or len(rows) != len(context["tables"]) or any(
                r["kind"] != "r" or r["has_children"] or r["persistence"] == "t" for r in rows):
            return facts
        resolved = {(r["schema"], r["name"]) for r in rows}
        statement, _ = plans.explain_statement(
            context["plan_sql"], analyze=False, allow_explain_analyze=self.target.allow_explain_analyze, verbose=True)
        result = self.executor._execute(statement, evidence_id, 0, tool="explain_plan_binding")
        if result["status"] != "success" or result.get("truncated"):
            return facts
        scanned = set()
        raw = result["result"][0][0]
        pending = [raw[0]["Plan"]]
        while pending:
            node = pending.pop()
            if "Relation Name" in node:
                scanned.add((node.get("Schema"), node["Relation Name"]))
            pending.extend(node.get("Plans", []))
        if resolved == scanned:
            facts["relations"] = [{"schema_name": schema, "table": name} for schema, name in sorted(resolved)]
        return facts

    def execution_plan(self, context, evidence_id, *, analyze=False):
        kind = "plan_measured" if analyze else "plan_estimated"
        if analyze and not self.target.allow_explain_analyze:
            return self._error(kind, f"target {self.target.target_id} is not a staging target; the query is not "
                                     "executed here (estimated plan only)")
        if analyze and context["plan_parameters"] == "generic":
            return self._error(kind, "the SQL has $n parameters and no values were given; not executed")
        if self.oids is None:
            self._resolve(context, evidence_id)  # table sizes for the estimated SEQ_SCAN_LARGE signal
        try:
            statement, generic = plans.explain_statement(
                context["plan_sql"], analyze=analyze, allow_explain_analyze=self.target.allow_explain_analyze)
        except ValueError as exc:
            return self._error(kind, exc)
        if analyze:
            timeout_ms = self.measure_timeout_for(context)
            measured = self._measure(statement, evidence_id, timeout_ms)
            if measured["status"] == "timeout":
                # Not an error: the query ran at least this long on staging, which is itself a measurement.
                return self._done(kind, {
                    "mode": "measured", "timed_out": True, "execution_ms_at_least": timeout_ms,
                    "parameters": context["plan_parameters"], "signals": [],
                    "note": f"the query did not finish within the {timeout_ms} ms measurement limit and was "
                            "cancelled; its plan nodes and actual rows are not available",
                    "measurement_conditions": f"one run on {self.target.target_id} ({self.target.environment}), no "
                                              "concurrent load added, cache state not controlled"}, raw=None)
            if measured["status"] != "success":
                return self._error(kind, measured["error"])
            raw = measured["raw"]
        else:
            result = self.executor._execute(statement, evidence_id, 0, tool="explain_plan")
            if result["status"] != "success":
                return self._error(kind, result["error"])
            raw = result["result"][0][0]
        signals = plan_signals(raw, self.table_rows)
        settings = self._plan_settings(evidence_id)
        summary = plans.summarize(raw, analyze=analyze, generic=generic,
                                  max_chars=BUDGET - json_chars(signals) - json_chars(settings) - 300)
        data = {**summary, "parameters": context["plan_parameters"], "signals": signals, "settings": settings}
        if analyze:
            data["measurement_conditions"] = (f"one run on {self.target.target_id} ({self.target.environment}), "
                                              "no concurrent load added, cache state not controlled")
            return self._done(kind, data, raw=raw)
        identity = self._plan_identity(context, evidence_id, generic)
        return self._done(kind, data, raw=raw, facts={"plan_identity": identity})

    def _plan_settings(self, evidence_id):
        """PLAN_SETTINGS as the target's sessions get them (pg_settings of this read-only session: a value set by
        ALTER ROLE or ALTER DATABASE for the application's role is not seen). A failure does not fail the plan."""
        if self.settings is None:
            names = ", ".join(f"'{n}'" for n in PLAN_SETTINGS)
            try:
                rows = self._rows(f"SELECT name, setting, unit, source FROM pg_settings WHERE name IN ({names}) "
                                  "ORDER BY name", evidence_id)
                self.settings = {"of": f"{self.target.target_id} ({self.target.environment}), this session",
                                 "values": [dict(r) for r in rows], "note": SETTINGS_NOTE}
            except _Failed as exc:
                self.settings = {"of": f"{self.target.target_id} ({self.target.environment})",
                                 "note": f"pg_settings is not readable: {exc}"}
        return self.settings

    def measure_timeout_for(self, context):
        """The measurement limit of this check: the configured one, stretched to TARGET_MARGIN x the latency target
        (context["latency_target_ms"]) so that a long target can be seen exceeded, at most MAX_MEASURE_TIMEOUT_MS."""
        target = context.get("latency_target_ms")
        if not target:
            return self.measure_timeout_ms
        return max(self.measure_timeout_ms, min(int(target * TARGET_MARGIN) + 1, MAX_MEASURE_TIMEOUT_MS))

    def _measure(self, statement, evidence_id, timeout_ms):
        """EXPLAIN ANALYZE on a separate read-only connection with the measurement timeout; audited.
        Returns {"status": success|timeout|error, "raw" | "error"}. The statement already passed the SQL policy
        (plans.explain_statement)."""
        options = (f"-c default_transaction_read_only=on -c statement_timeout={int(timeout_ms)} "
                   "-c lock_timeout=1000")
        started = time.monotonic()
        executing = float("inf")  # set when the statement is sent
        with measure_lock(self.target.target_id):
            try:
                with psycopg.connect(self.target.dsn(), autocommit=True, connect_timeout=5,
                                     application_name=self.target.application_name("measure"),
                                     options=options) as conn:
                    executing = time.monotonic()  # after the wait for the per-target lock and the connection
                    value = conn.execute(statement).fetchone()[0]
                outcome = {"status": "success", "raw": value}
            except psycopg.errors.QueryCanceled as exc:
                # The same error (57014) for our statement_timeout and for a cancel from another session
                # (pg_cancel_backend): only the timeout is a measurement ("at least the limit").
                # The message is translated when the server's lc_messages is not English, so the elapsed time
                # decides as well: reaching the limit is the timeout.
                message = (exc.diag.message_primary or str(exc)).strip()
                if "statement timeout" in message or time.monotonic() - executing >= timeout_ms / 1000:
                    outcome = {"status": "timeout"}
                else:
                    outcome = {"status": "error", "error": f"the measurement was cancelled, not timed out: {message}"}
            except psycopg.Error as exc:
                outcome = {"status": "error", "error": str(exc).strip()}
        self.executor.audit.write(evidence_id=evidence_id, turn=0, tool="measure", sql=statement, allowed=True,
                                  status=outcome["status"], ms=round((time.monotonic() - started) * 1000),
                                  timeout_ms=timeout_ms, error=outcome.get("error"))
        return outcome

    # ---- 2. table schema ---------------------------------------------------------------------------
    def table_schema(self, context, evidence_id):
        names = self._names(context)
        try:
            rows = self._rows(
                "SELECT c.oid::bigint AS oid, n.nspname AS schema, c.relname AS name, c.relkind AS kind, "
                "c.reltuples::bigint AS estimated_rows, "
                "c.relpages::bigint * current_setting('block_size')::int AS estimated_bytes, "
                "(SELECT array_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) "
                "|| CASE WHEN a.attnotnull THEN ' not null' ELSE '' END ORDER BY a.attnum) FROM pg_attribute a "
                "WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns, "
                # Index definitions from the catalog only: pg_get_indexdef() and pg_get_expr() open the table and
                # wait for its lock (an ALTER TABLE pending behind a reader blocks them). Expressions and partial
                # index conditions are read separately in _index_expressions, which may fail alone.
                "(SELECT json_agg(json_build_object('oid', i.indexrelid::bigint, 'name', ic.relname, 'method', am.amname, "
                "'unique', i.indisunique, "
                # keys: the search key columns (indnkeyatts) with their order from indoption (1 = DESC,
                # 2 = NULLS FIRST; shown only when not the default); include: INCLUDE columns, not searchable.
                "'primary', i.indisprimary, 'keys', (SELECT array_agg(CASE WHEN k.attnum > 0 THEN ia.attname "
                "ELSE '(expression)' END || CASE WHEN k.opt & 1 = 1 THEN ' DESC' ELSE '' END || CASE "
                "WHEN k.opt & 1 = 1 AND k.opt & 2 = 0 THEN ' NULLS LAST' WHEN k.opt & 1 = 0 AND k.opt & 2 = 2 "
                "THEN ' NULLS FIRST' ELSE '' END ORDER BY k.ord) "
                "FROM unnest(i.indkey::int2[], i.indoption::int2[]) WITH ORDINALITY AS k(attnum, opt, ord) "
                "LEFT JOIN pg_attribute ia ON ia.attrelid = i.indrelid AND ia.attnum = k.attnum "
                "WHERE k.ord <= i.indnkeyatts), "
                "'include', (SELECT array_agg(ia.attname ORDER BY k.ord) "
                "FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord) "
                "JOIN pg_attribute ia ON ia.attrelid = i.indrelid AND ia.attnum = k.attnum "
                "WHERE k.ord > i.indnkeyatts), "
                "'has_expressions', i.indexprs IS NOT NULL, 'partial', i.indpred IS NOT NULL)) "
                "FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid JOIN pg_am am ON am.oid = ic.relam "
                "WHERE i.indrelid = c.oid) AS indexes, "
                "(SELECT array_agg(pg_get_constraintdef(k.oid)) FROM pg_constraint k WHERE k.conrelid = c.oid "
                "AND k.contype IN ('p', 'u', 'f')) AS constraints, "
                "s.n_live_tup, s.n_mod_since_analyze, s.last_analyze, s.last_autoanalyze "
                "FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                "LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid WHERE c.oid IN ("
                + ", ".join(f"to_regclass({_literal(n)})" for n in names) + ")", evidence_id)
        except (_Failed, ValueError) as exc:
            return self._error("schema", exc)
        self.oids = [r["oid"] for r in rows]
        self.table_rows = _rows_by_name(rows, "estimated_rows")
        self._index_expressions(rows, evidence_id)
        found = {r["name"] for r in rows}
        data = {"tables": rows, "unresolved": [t["name"] for t in context["tables"] if t["name"] not in found],
                "note": "estimated_rows and estimated_bytes are pg_class.reltuples and relpages as of the last "
                        "VACUUM or ANALYZE (read from the catalog, which takes no lock on the tables)"}
        try:
            data = _fit_schema(data, context["sql"])
        except _Failed as exc:
            return self._error("schema", exc)
        return self._done("schema", data)

    def _index_expressions(self, tables, evidence_id):
        """Expressions and partial-index conditions, which need pg_get_expr (it waits for the table lock).
        Read in their own statement so a lock affects only them: they are then reported as not readable."""
        wanted = [i for t in tables for i in (t["indexes"] or []) if i["has_expressions"] or i["partial"]]
        if not wanted:
            return
        reason = "not returned by the catalog"
        try:
            rows = self._rows(
                "SELECT i.indexrelid::bigint AS oid, pg_get_expr(i.indexprs, i.indrelid) AS expressions, "
                "pg_get_expr(i.indpred, i.indrelid) AS predicate FROM pg_index i "
                f"WHERE i.indrelid IN ({', '.join(str(t['oid']) for t in tables)}) "
                "AND (i.indexprs IS NOT NULL OR i.indpred IS NOT NULL)", evidence_id)
            found = {r["oid"]: r for r in rows}  # by oid: two schemas may hold indexes of the same name
        except _Failed as exc:
            found, reason = {}, f"not readable now ({exc})"
        for index in wanted:
            if index["oid"] in found:
                index["expressions"] = found[index["oid"]]["expressions"]
                index["predicate"] = found[index["oid"]]["predicate"]
            else:
                index["expressions"] = index["predicate"] = reason

    # ---- 3. previous queries -----------------------------------------------------------------------
    def _statements(self, evidence_id):
        if self.statements is None:
            self.statements = self._rows(
                "SELECT queryid::text AS queryid, calls, round(mean_exec_time::numeric, 3) AS mean_ms, "
                "round(max_exec_time::numeric, 3) AS max_ms, round(total_exec_time::numeric, 1) AS total_ms, rows, "
                "shared_blks_hit, shared_blks_read, temp_blks_written, query, count(*) OVER () AS total_statements "
                "FROM pg_stat_statements "
                "WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) "
                f"ORDER BY total_exec_time DESC LIMIT {STATEMENT_SCAN}", evidence_id)
        return self.statements

    def previous_queries(self, context, evidence_id, *, limit=None):
        try:
            entries = self._statements(evidence_id)
        except _Failed as exc:
            return self._error("previous_queries", f"pg_stat_statements is not readable: {exc}")
        limit = RELATED_LIMIT if limit is None else limit
        statements = _by_queryid(entries)
        mine = _fingerprint(context["sql"])
        same, related, ddl, explains = [], [], [], 0
        for s in statements:
            if _is_explain(s["query"]):
                explains += 1
                continue
            stats = {k: v for k, v in s.items() if k not in ("query", "total_statements")}
            if mine and _fingerprint(s["query"]) == mine:
                same.append(stats)
                continue
            parsed = tables_of(s["query"])
            if not parsed:
                continue
            shared = sorted({t["name"] for t in parsed["tables"] for c in context["tables"] if _same_table(t, c)})
            if shared and _is_ddl(s["query"]):
                ddl.append({**stats, "shared_tables": shared, "query": s["query"]})
            elif shared:
                related.append({**stats, "shared_tables": shared, "writes": parsed["writes"], "query": s["query"]})
        related.sort(key=lambda r: r["calls"], reverse=True)
        total = max([s.get("total_statements") or 0 for s in entries[:1]] + [len(entries)])
        data = {
            "scanned": (f"top {len(entries)} of {total} pg_stat_statements entries by total execution time, one per "
                        f"queryid ({len(statements)} statements; an entry per user and level is merged)"),
            "excluded": f"{explains} EXPLAIN statements (plans, not executions of an existing statement)",
            "same_statement": {"matched_by": "query fingerprint (same statement, any constant values)",
                               "executions": same},
            "related": {"purpose": "frequently executed existing statements that use the same tables",
                        "matched": len(related), "shown": f"top {limit} by calls",
                        "statements": related[:limit]},
            "ddl_on_same_tables": {"purpose": "schema changes and utility statements recorded on the same tables "
                                              "(lock risk: most take ACCESS EXCLUSIVE while they run)",
                                   "statements": ddl[:DDL_LIMIT]},
        }
        source = "postgres"
        if same and self.executor.metrics:
            trend = self.executor.metrics.query({"metric_type": "query_stats", "target": same[0]["queryid"],
                                                 "limit": 6})
            data["same_statement"]["recent_rate"] = trend
            source = "postgres+prometheus"
        if total > len(entries) or getattr(entries, "truncated", False):
            data["not_scanned"] = (f"{total - len(entries)} entries with less total execution time were not "
                                   "matched; an existing statement among them is not listed here")
        try:
            data = _fit_queries(data)
        except _Failed as exc:
            return self._error("previous_queries", exc)
        shown = ([e["queryid"] for e in same] + [r["queryid"] for r in data["related"]["statements"]]
                 + [r["queryid"] for r in data["ddl_on_same_tables"]["statements"]])
        return self._done("previous_queries", data, source=source, facts={"queryids": shown})

    def _dependents(self, oids, evidence_id):
        """(oids, {"views": {view: [names]}, "children": {parent: [names]}}, read completely): the relations a SELECT
        on oids also locks. A view locks its base tables; a partitioned (or inheritance) parent locks its children,
        all of them here, since which partitions survive pruning is only known from a plan, and under the lock that
        matters the plan cannot be read: a lock on a pruned partition may be counted, a lock that blocks is not
        missed. Followed through views of partitions and the reverse. Catalog reads only (pg_rewrite, pg_depend,
        pg_inherits): no lock on the tables."""
        seen, frontier, found, through = set(oids), list(oids), [], {"views": {}, "children": {}}
        for _ in range(DEPENDENT_DEPTH):
            if not frontier:
                return found, through, True
            in_list = ", ".join(str(o) for o in frontier)
            try:
                rows = self._all_rows(
                    "SELECT DISTINCT 'views' AS via, r.ev_class::regclass::text AS parent, d.refobjid::bigint AS oid, "
                    "d.refobjid::regclass::text AS name FROM pg_rewrite r "
                    "JOIN pg_class v ON v.oid = r.ev_class AND v.relkind = 'v' "
                    "JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid "
                    "AND d.refclassid = 'pg_class'::regclass AND d.refobjid <> r.ev_class "
                    f"WHERE r.ev_class IN ({in_list}) "
                    "UNION SELECT 'children', i.inhparent::regclass::text, i.inhrelid::bigint, "
                    f"i.inhrelid::regclass::text FROM pg_inherits i WHERE i.inhparent IN ({in_list}) "
                    "ORDER BY 1, 2, 4, 3", evidence_id, DEPENDENT_ROWS - len(found))
            except _Failed:
                return found, through, False
            frontier = []
            for r in rows:
                through[r["via"]].setdefault(r["parent"], []).append(r["name"])
                if r["oid"] not in seen:
                    seen.add(r["oid"])
                    found.append(r["oid"])
                    frontier.append(r["oid"])
            if rows.truncated:  # more than DEPENDENT_ROWS: the ones read are checked, a lock on the rest is missed
                return found, through, False
        return found, through, not frontier

    # ---- 4. operation logs -------------------------------------------------------------------------
    def operation_logs(self, context, evidence_id, *, match_key=None, start_timestamp=None, end_timestamp=None):
        oids = self._resolve(context, evidence_id)
        data, sources, facts = {}, ["postgres"], {}
        if not oids:
            return self._error("operation_logs", "no table of the input SQL was resolved in the catalog")
        bases, through, dependents_read = self._dependents(oids, evidence_id)
        in_list = ", ".join(str(o) for o in oids + bases)
        try:
            # One row per table and per index, partitions included: with many partitions the most used come first
            # and the totals say how many were not read.
            tables = self._rows(
                "SELECT relname AS table, seq_scan, seq_tup_read, idx_scan, n_tup_ins, n_tup_upd, n_tup_del, "
                f"n_dead_tup, count(*) OVER () AS total FROM pg_stat_user_tables WHERE relid IN ({in_list}) "
                f"ORDER BY seq_tup_read DESC NULLS LAST, relname LIMIT {INTERNAL_ROW_LIMIT}", evidence_id)
            indexes = self._rows(
                "SELECT relname AS table, indexrelname AS index, idx_scan, idx_tup_read, last_idx_scan, "
                "(SELECT relpages FROM pg_class WHERE oid = indexrelid)::bigint * current_setting('block_size')::int "
                "AS estimated_bytes, count(*) OVER () AS total "
                f"FROM pg_stat_user_indexes WHERE relid IN ({in_list}) "
                f"ORDER BY idx_scan DESC NULLS LAST, indexrelname LIMIT {INTERNAL_ROW_LIMIT}", evidence_id)
            data["table_activity"] = {"counters": "cumulative since the statistics reset, not rates"}
            for key, rows in (("tables", tables), ("indexes", indexes)):
                total = rows[0]["total"] if rows else 0
                data["table_activity"][key] = [{k: v for k, v in r.items() if k != "total"} for r in rows]
                if total > len(rows):
                    data["table_activity"][f"{key}_not_read"] = total - len(rows)
        except _Failed as exc:
            data["table_activity"] = {"status": "error", "error": str(exc)}
        try:
            locks = self._rows(
                "SELECT l.relation::regclass::text AS relation, l.mode, l.granted, l.pid, a.state, a.wait_event_type, "
                "a.wait_event, round(extract(epoch FROM now() - a.xact_start)::numeric, 1) AS xact_seconds, "
                "pg_blocking_pids(l.pid) AS blocked_by, left(a.query, 200) AS query, "
                # Counted over every lock before LIMIT: with many waiters the 50 rows shown must not decide
                # whether an ACCESS EXCLUSIVE exists (it is also sorted first, so it is among the rows shown).
                "count(*) FILTER (WHERE l.mode = 'AccessExclusiveLock') OVER () AS n_conflicts, "
                "count(*) FILTER (WHERE NOT l.granted AND l.mode <> 'AccessExclusiveLock') OVER () AS n_other_waits, "
                "count(*) FILTER (WHERE l.granted) OVER () AS n_held, count(*) OVER () AS n_locks "
                # pg_locks covers every database of the server, and a database copied from a template has the
                # same table oids: only this database's locks are about this SQL.
                f"FROM pg_locks l LEFT JOIN pg_stat_activity a ON a.pid = l.pid WHERE l.relation IN ({in_list}) "
                "AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database()) "
                "AND l.pid IS DISTINCT FROM pg_backend_pid() "
                f"ORDER BY l.mode = 'AccessExclusiveLock' DESC, l.granted, a.xact_start NULLS LAST LIMIT {LOCK_ROWS}",
                evidence_id)
            counts = {k: (locks[0][k] if locks else 0) for k in ("n_conflicts", "n_other_waits", "n_held", "n_locks")}
            locks = [{k: v for k, v in r.items() if k not in counts} for r in locks]
            # A plain SELECT (ACCESS SHARE) conflicts only with ACCESS EXCLUSIVE. A waiting ACCESS EXCLUSIVE request
            # (e.g. ALTER TABLE behind a long transaction) blocks every SELECT that arrives after it, so held and
            # awaited ones both count. Other waits (writers among themselves) do not block the SELECT.
            conflicts = [r for r in locks if r["mode"] == "AccessExclusiveLock"]
            other_waits = [r for r in locks if not r["granted"] and r["mode"] != "AccessExclusiveLock"]
            data["locks"] = {"observed": "current state only; a plain SELECT conflicts only with ACCESS EXCLUSIVE, "
                                         "held or awaited",
                             "select_conflicts": conflicts, "other_waits": other_waits,
                             "held_by_other_sessions": counts["n_held"]}
            if counts["n_locks"] > len(locks):
                data["locks"]["shown"] = (f"{len(locks)} of {counts['n_locks']} locks (ACCESS EXCLUSIVE first); "
                                          f"{counts['n_conflicts']} ACCESS EXCLUSIVE and {counts['n_other_waits']} "
                                          "other waits in all")
            if through["views"]:
                data["locks"]["through_views"] = through["views"]
            if through["children"]:
                data["locks"]["through_partitions"] = through["children"]
            # Locks on a view's base tables or a parent's partitions were not all read: a conflict there would be
            # missed, so the lock state counts as not observed (never "no conflict"); conflicts seen still count.
            facts = {"blocking_observed": dependents_read, "select_conflicts": counts["n_conflicts"],
                     "other_waits": counts["n_other_waits"]}
            if not dependents_read:
                data["locks"]["incomplete"] = ("the base tables of a view or the partitions of a table in the SQL "
                                               "were not all resolved; their locks were not checked")
        except _Failed as exc:
            data["locks"] = {"status": "error", "error": str(exc)}
            facts = {"blocking_observed": False}
        if self.executor.metrics:
            sources.append("prometheus")
            data["table_scan_rates"] = {t["name"]: self.executor.metrics.query(
                {"metric_type": "table_scans", "target": (t["schema"] + "." if t["schema"] else "") + t["name"],
                 "limit": 6}) for t in context["tables"][:LOG_TABLES]}
        else:
            data["table_scan_rates"] = {"status": "error", "error": "no Prometheus source is configured for this target"}
        if self.executor.logs:
            sources.append("pg_log")
            window = {"start_timestamp": start_timestamp, "end_timestamp": end_timestamp} if start_timestamp else {}
            keys = [match_key] if match_key else [t["name"] for t in context["tables"][:LOG_TABLES]]
            data["log"] = {key: self.executor.logs.read({"log_type": "pg_log", "match_key": key,
                                                         "lines": LOG_LINES_PER_TABLE, **window}) for key in keys}
        else:
            data["log"] = {"status": "error", "error": "no log directory is configured for this target"}
        return self._done("operation_logs", _fit_operations(data), source="+".join(sources), facts=facts)


_SUMMED = ("calls", "total_ms", "rows", "shared_blks_hit", "shared_blks_read", "temp_blks_written")


def _by_queryid(entries):
    """One statement per queryid. pg_stat_statements keeps an entry per user (and per top-level or nested call) of
    the same statement, so a statement run by two roles was listed twice and took two of the few places shown (#71).
    Counters are summed, the mean recomputed from the totals, the maximum kept; the order (by total time) stays."""
    merged = {}
    for e in entries:
        m = merged.get(e["queryid"])
        if m is None:
            merged[e["queryid"]] = {**e}
            continue
        for key in _SUMMED:
            if isinstance(e.get(key), (int, float)) and isinstance(m.get(key), (int, float)):
                m[key] = m[key] + e[key]
        if isinstance(e.get("max_ms"), (int, float)) and isinstance(m.get("max_ms"), (int, float)):
            m["max_ms"] = max(m["max_ms"], e["max_ms"])
        m["entries"] = m.get("entries", 1) + 1
    for m in merged.values():
        if m.get("entries", 1) > 1 and isinstance(m.get("total_ms"), (int, float)) and m.get("calls"):
            m["mean_ms"] = round(m["total_ms"] / m["calls"], 3)
            m["total_ms"] = round(m["total_ms"], 1)
    return list(merged.values())


# ---- sizing (notes first, then shorten the least important parts) ----------------------------------------
def _fit_queries(data):
    for limit in (QUERY_TEXT_CHARS, 150, 60):
        for s in data["related"]["statements"] + data.get("ddl_on_same_tables", {}).get("statements", []):
            s["query"] = s["query"] if len(s["query"]) <= limit else s["query"][:limit] + "…"
        if json_chars(data) <= BUDGET:
            return data
    while json_chars(data) > BUDGET and data["related"]["statements"]:
        data["related"]["statements"].pop()
        data["related"]["truncated"] = True
    for part, key in (("ddl_on_same_tables", "statements"), ("same_statement", "executions")):
        rows = (data.get(part) or {}).get(key) or []
        while json_chars(data) > BUDGET and rows:
            rows.pop()
            data[part]["truncated"] = True
    return _within_budget(data, "previous queries")


def _within_budget(data, what):
    """The last check of every sized result: the session would cut a larger one in the middle of its JSON, losing
    whatever comes after the cut without saying so. Each _fit_* function has already shortened its own parts."""
    if json_chars(data) > BUDGET:
        raise _Failed(f"the {what} result is still over {BUDGET} characters after shortening")
    return data


def _fit_schema(data, sql):
    """A SQL over many wide tables passes the result size, and the cut would drop the last tables. Shorten in turn:
    columns the SQL does not name, then indexes on none of the named columns (each table says how many it left
    out), then the foreign keys."""
    if json_chars(data) <= BUDGET:
        return data
    named = set(re.findall(r"[a-z_][a-z0-9_$]*", sql.lower()))

    def mentioned(text):
        return text.split(" ", 1)[0].strip('"').lower() in named
    for table in data["tables"]:
        for index in table.get("indexes") or []:
            index.pop("oid", None)  # only used to attach the expressions, already done
        columns = table.get("columns") or []
        kept = [c for c in columns if mentioned(c)]
        if len(kept) < len(columns):
            table["columns"], table["columns_left_out"] = kept, len(columns) - len(kept)
    if json_chars(data) > BUDGET:
        for table in data["tables"]:
            indexes = table.get("indexes") or []
            kept = [i for i in indexes if any(mentioned(k) for k in (i.get("keys") or []))]
            if len(kept) < len(indexes):
                table["indexes"], table["indexes_left_out"] = kept, len(indexes) - len(kept)
    if json_chars(data) > BUDGET:
        for table in data["tables"]:
            constraints = table.get("constraints") or []
            kept = [c for c in constraints if not c.startswith("FOREIGN KEY")]
            if len(kept) < len(constraints):
                table["constraints"], table["foreign_keys_left_out"] = kept, len(constraints) - len(kept)
    # Every column named (a SELECT of hundreds of columns): the same number of columns, then indexes, per table,
    # lowered until it fits, so every table keeps its first ones and says how many it left out.
    for key in ("columns", "indexes"):
        cap = max([len(t.get(key) or []) for t in data["tables"]] + [0])
        while json_chars(data) > BUDGET and cap > 0:
            cap = cap * 3 // 4
            for table in data["tables"]:
                items = table.get(key) or []
                if len(items) > cap:
                    table[key] = items[:cap]
                    table[f"{key}_left_out"] = table.get(f"{key}_left_out", 0) + len(items) - cap
    return _within_budget(data, "schema")


def _fit_locks(data):
    """Shorten the lock rows before anything else is cut: query texts first, then the other waits, then the conflicts
    beyond the first few. The counts (and the conclusion) come from the whole pg_locks, so only examples are lost;
    each list says how many rows it left out."""
    locks = data.get("locks")
    if not isinstance(locks, dict) or "select_conflicts" not in locks:
        return
    for query_chars, waits, conflicts in ((80, None, None), (80, 10, None), (40, 3, 5), (0, 0, 3)):
        if json_chars(data) <= BUDGET:
            return
        for key, keep in (("other_waits", waits), ("select_conflicts", conflicts)):
            rows = locks[key]
            for r in rows:
                if isinstance(r.get("query"), str) and len(r["query"]) > query_chars:
                    r["query"] = r["query"][:query_chars] + "…" if query_chars else None
                if isinstance(r.get("blocked_by"), list) and len(r["blocked_by"]) > 5:
                    r["blocked_by"] = r["blocked_by"][:5] + [f"+{len(r['blocked_by']) - 5} more"]
            if keep is not None and len(rows) > keep:
                left_out = len(rows) - keep + locks.get(f"{key}_left_out", 0)
                locks[key] = rows[:keep]
                locks[f"{key}_left_out"] = left_out


def _fit_operations(data):
    if json_chars(data) <= BUDGET:
        return data
    _fit_locks(data)
    logs = data.get("log")
    if isinstance(logs, dict):
        for result in logs.values():
            if isinstance(result, dict) and result.get("content"):
                lines = result["content"].split("\n")
                while lines and json_chars(data) > BUDGET:
                    lines.pop(0)  # oldest first
                    result["content"] = "\n".join(lines)
                    result["truncated"] = True
    if json_chars(data) > BUDGET:
        data["table_scan_rates"] = {"status": "error", "error": "left out to fit the result size"}
    activity = data.get("table_activity")
    if json_chars(data) > BUDGET and isinstance(activity, dict):
        activity["indexes"] = activity.get("indexes", [])[:10]
    # Many partitions: one activity row and one name per partition.
    if json_chars(data) > BUDGET and isinstance(activity, dict) and len(activity.get("tables") or []) > 10:
        activity["tables_left_out"], activity["tables"] = len(activity["tables"]) - 10, activity["tables"][:10]
    locks = data.get("locks")
    if json_chars(data) > BUDGET and isinstance(locks, dict):
        for key in ("through_views", "through_partitions"):
            if key in locks:
                locks[key] = {parent: f"{len(names)} relations" for parent, names in locks[key].items()}
    if json_chars(data) > BUDGET:
        data["log"] = {"status": "error", "error": "left out to fit the result size"}
    # Never an error here: the lock facts decide the conclusion. The examples go last, the counts stay.
    if json_chars(data) > BUDGET and isinstance(activity, dict):
        data["table_activity"] = {"status": "error", "error": "left out to fit the result size"}
    if json_chars(data) > BUDGET and isinstance(locks, dict):
        for key in ("select_conflicts", "other_waits"):
            if isinstance(locks.get(key), list):
                locks[f"{key}_left_out"] = locks.get(f"{key}_left_out", 0) + len(locks[key])
                locks[key] = []
    return data
