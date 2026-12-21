"""query_metrics: PostgreSQL and host time series from Prometheus (postgres_exporter, node_exporter, process-exporter,
the Kubernetes pod exporter).

The tool name, parameters and result shape follow the DBA-Bench query_metrics tool the agent was evaluated with
(metric_type, target, limit, start_timestamp/end_timestamp in UTC, step_seconds; series on a fixed grid). The
catalog is the service's own: only series a standard exporter provides, so some benchmark metrics are absent and
a few are new (see METRICS). help('query_metrics') returns the catalog.

The result is sized to what the model sees (limits.MODEL_RESULT_MAX_CHARS): series are ranked by their latest value
of the first field and at most MAX_SERIES are kept (the result says how many were left out), then the oldest points
are dropped. Notes come before the series so they are never cut.
"""
import json
import math
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import datetime, timezone

from monitoring_agent.tools.limits import MODEL_RESULT_MAX_CHARS, json_chars

MAX_POINTS = 360           # per series and request
DEFAULT_LIMIT = 10         # latest points when no window is given
MAX_SERIES = 20           # per result; per-table metrics on a large schema return one series per table
HTTP_TIMEOUT_SECONDS = 5
TIME_FORMAT = "%Y-%m-%d %H:%M:%S"
_TARGET_VALUE = re.compile(r"^[A-Za-z0-9_.$-]{1,128}$")


@dataclass(frozen=True)
class Metric:
    name: str
    source: str        # "postgres" (postgres_exporter), "node" (node_exporter), "process" (process-exporter,
                       # postgres group) or "pod" (the DB pod's containers, Kubernetes API). All but postgres are
                       # series of the DB server and share the host selector
    description: str
    fields: dict       # field -> PromQL template; {S} = label matchers of the source, {P} = the postgres_exporter
                       # matchers (a host metric with a field from postgres_exporter), {w} = rate window
    series: tuple      # labels that name one series; () = a single series
    target: str = ""   # what `target` selects, "" = not supported


def _rel(field):
    return f"pg_stat_user_tables_{field}{{S}}"


METRICS = (
    Metric("active_connections", "postgres",
           "Sessions by state from pg_stat_activity (all databases).",
           {"connections": 'sum(pg_stat_activity_count{state="active",S})',
            "idle_in_transaction": 'sum(pg_stat_activity_count{state=~"idle in transaction.*",S})',
            "total": "sum(pg_stat_activity_count{S})"}, ()),
    Metric("oldest_transaction", "postgres",
           "Age of the oldest open transaction, any state (pg_stat_activity.xact_start).",
           {"max_tx_duration_sec": "max(pg_stat_activity_max_tx_duration{S})"}, ()),
    Metric("transactions", "postgres", "Commits and rollbacks per second (pg_stat_database).",
           {"transactions_per_sec": "sum(rate(pg_stat_database_xact_commit{S}[{w}]))",
            "rollbacks_per_sec": "sum(rate(pg_stat_database_xact_rollback{S}[{w}]))"}, ()),
    Metric("qps", "postgres", "Statement executions per second (pg_stat_statements calls).",
           {"queries_per_second": "sum(rate(pg_stat_statements_calls_total{S}[{w}]))"}, ()),
    Metric("query_stats", "postgres",
           "Per-statement rates from pg_stat_statements; without target, the 10 statements with the most execution "
           "time in each step. The exporter keeps only its top statements by total time.",
           {"calls_per_sec": "sum by (queryid) (rate(pg_stat_statements_calls_total{S}[{w}]))",
            "exec_ms_per_sec": "sum by (queryid) (rate(pg_stat_statements_seconds_total{S}[{w}])) * 1000",
            "mean_ms": "sum by (queryid) (rate(pg_stat_statements_seconds_total{S}[{w}])) * 1000 / "
                       "sum by (queryid) (rate(pg_stat_statements_calls_total{S}[{w}]))",
            "rows_per_sec": "sum by (queryid) (rate(pg_stat_statements_rows_total{S}[{w}]))"},
           ("queryid",), target="queryid"),
    Metric("cache_hit_ratio", "postgres",
           "Shared buffer hit percentage (pg_stat_database blks_hit/blks_read); no value for a step without block "
           "reads or hits.",
           # Only a zero denominator is excluded: the rates can be far below 1/s on a quiet database.
           {"percent": "100 * sum(rate(pg_stat_database_blks_hit{S}[{w}])) / (sum(rate("
                       "pg_stat_database_blks_hit{S}[{w}])) + sum(rate(pg_stat_database_blks_read{S}[{w}])) > 0)"}, ()),
    Metric("temp_and_deadlocks", "postgres", "Temporary file bytes and deadlocks (pg_stat_database).",
           {"temp_mb_per_sec": "sum(rate(pg_stat_database_temp_bytes{S}[{w}])) / 1000000",
            "deadlocks_per_sec": "sum(rate(pg_stat_database_deadlocks{S}[{w}]))"}, ()),
    Metric("locks", "postgres", "Locks held or awaited, by lock mode (pg_locks).",
           {"count": "sum by (mode) (pg_locks_count{S})"}, ("mode",)),
    Metric("dead_tuple_backlog", "postgres", "Dead and live tuple estimates per table (pg_stat_user_tables).",
           {"estimated_dead_tuples": f"sum by (schemaname, relname) ({_rel('n_dead_tup')})",
            "estimated_live_tuples": f"sum by (schemaname, relname) ({_rel('n_live_tup')})",
            "modified_since_analyze": f"sum by (schemaname, relname) ({_rel('n_mod_since_analyze')})"},
           ("schemaname", "relname"), target="relation"),
    Metric("relation_churn", "postgres", "Row changes per second per table (pg_stat_user_tables).",
           {"inserted_tps": f"sum by (schemaname, relname) (rate({_rel('n_tup_ins')}[{{w}}]))",
            "updated_tps": f"sum by (schemaname, relname) (rate({_rel('n_tup_upd')}[{{w}}]))",
            "deleted_tps": f"sum by (schemaname, relname) (rate({_rel('n_tup_del')}[{{w}}]))"},
           ("schemaname", "relname"), target="relation"),
    Metric("table_scans", "postgres", "Sequential and index scans per second per table (pg_stat_user_tables).",
           {"seq_scans_per_sec": f"sum by (schemaname, relname) (rate({_rel('seq_scan')}[{{w}}]))",
            "seq_rows_read_per_sec": f"sum by (schemaname, relname) (rate({_rel('seq_tup_read')}[{{w}}]))",
            "idx_scans_per_sec": f"sum by (schemaname, relname) (rate({_rel('idx_scan')}[{{w}}]))"},
           ("schemaname", "relname"), target="relation"),
    Metric("cpu", "node", "Host CPU busy percentage (node_exporter, all CPUs).",
           {"percent": '100 * (1 - avg(rate(node_cpu_seconds_total{mode="idle",S}[{w}])))'}, ()),
    Metric("memory", "node", "Host memory in use, percent of total (MemAvailable).",
           {"percent": "100 * (1 - sum(node_memory_MemAvailable_bytes{S}) / sum(node_memory_MemTotal_bytes{S}))"}, ()),
    Metric("disk_io", "node", "Host disk throughput (node_exporter, all devices).",
           {"read_mb_per_second": "sum(rate(node_disk_read_bytes_total{S}[{w}])) / 1000000",
            "write_mb_per_second": "sum(rate(node_disk_written_bytes_total{S}[{w}])) / 1000000"}, ()),
    # Where node_exporter cannot run (no DaemonSet in a shared namespace), process-exporter next to the DB still
    # sees the PostgreSQL processes. Same definitions as the backend's ResourceMetric (resource charts and incident
    # rules): cpu, memory (memtype) and disk read. Change both together; tests pin the PromQL.
    Metric("db_cpu", "process", "CPU used by the PostgreSQL server processes, in cores (process-exporter). "
           "Use it when host cpu is not collected.",
           {"cores": 'sum(rate(namedprocess_namegroup_cpu_seconds_total{groupname="postgres",S}[{w}]))'}, ()),
    Metric("db_memory", "process", "Memory held by the PostgreSQL server processes, proportional resident MB "
           "(process-exporter).",
           {"resident_mb": 'sum(namedprocess_namegroup_memory_bytes{groupname="postgres",'
                           'memtype="proportionalResident",S}) / 1000000'}, ()),
    # Reads are blocks PostgreSQL read outside shared buffers (blks_read x 8 KB): the process read_bytes counts only
    # storage reads and stays at 0 on a database whose files fit in the OS cache (DBDP-Server#85, measured 12-01).
    Metric("db_disk_io", "process",
           "PostgreSQL disk throughput. Reads are blocks read outside shared buffers, OS cache hits included "
           "(pg_stat_database); writes are bytes the PostgreSQL processes wrote to storage (process-exporter). "
           "Reads are absent when no PostgreSQL selector is configured.",
           {"read_mb_per_second": "sum(rate(pg_stat_database_blks_read{P}[{w}])) * 8192 / 1000000",
            "write_mb_per_second": 'sum(rate(namedprocess_namegroup_write_bytes_total{groupname="postgres",S}[{w}]))'
                                   " / 1000000"}, ()),
    # On Kubernetes the pod exporter labels the DB pod's containers with the same target as the DB exporters.
    # Limits and restarts need read access to the pods API; without it only usage is present.
    Metric("pod_resources", "pod",
           "CPU and memory of each container in the DB pod with its limits and restarts (Kubernetes). Memory is the "
           "working set, which includes page cache, so it is higher than db_memory. last_terminated_oom stays 1 after "
           "an OOM kill until the container ends again: a new OOM kill shows as restarts_in_last_5m above 0 with it. "
           "Limit and restart fields are absent when no limit is set or the pod spec is not collected.",
           {"cpu_cores": "sum by (container) (k8s_pod_container_cpu_cores{S})",
            "cpu_limit_cores": "sum by (container) (k8s_pod_container_cpu_limit_cores{S})",
            "memory_mb": "sum by (container) (k8s_pod_container_memory_bytes{S}) / 1000000",
            "memory_limit_mb": "sum by (container) (k8s_pod_container_memory_limit_bytes{S}) / 1000000",
            # A counter that starts from 0 when the pod is recreated: only its increase is meaningful. A fixed 5m
            # window, since the pod exporter is scraped less often than the rate window may assume.
            "restarts_in_last_5m": "sum by (container) (increase(k8s_pod_container_restarts_total{S}[5m]))",
            "last_terminated_oom": "max by (container) (k8s_pod_container_last_terminated_oom{S})"}, ("container",)),
)
HOST_FALLBACK = {"cpu": "db_cpu or pod_resources", "memory": "db_memory or pod_resources",
                 "disk_io": "db_disk_io"}
BY_NAME = {m.name: m for m in METRICS}

DESCRIPTION = (
    "Query PostgreSQL time-series observations. Metric types, fields and target scope come from the current "
    "PostgreSQL metric catalog (help('query_metrics')); history windows use UTC time and a fixed sampler step. "
    "Use execute_sql for current-state SQL details.")


def available(target):
    """Catalog entries the target's configuration can serve."""
    if not target.prometheus_url:
        return []
    return [m for m in METRICS if m.source == "postgres" or target.node_selector]


def tool_schema(target):
    names = [m.name for m in available(target)]
    return {"type": "function", "function": {
        "name": "query_metrics",
        "description": DESCRIPTION,
        "parameters": {"type": "object", "properties": {
            "metric_type": {"type": "string", "enum": names,
                            "description": "PostgreSQL metric name declared in the catalog."},
            "target": {"type": "string", "description": (
                "Entity to select for per-entity metrics (a table as relation or schema.relation, or a queryid); "
                "omit it to return all available series.")},
            "limit": {"type": "integer", "description": (
                "Number of latest points returned per time series when no time window is given; an explicit history "
                "window is returned in full.")},
            "start_timestamp": {"type": "string", "description": (
                "UTC window start time, format YYYY-MM-DD HH:mm:ss; must be provided together with end_timestamp.")},
            "end_timestamp": {"type": "string", "description": (
                "UTC window end time, format YYYY-MM-DD HH:mm:ss; must be provided together with start_timestamp.")},
            "step_seconds": {"type": "integer", "description": "A positive integer multiple of the fixed sampler step."},
        }, "required": ["metric_type"]},
    }}


def capabilities(target):
    """help('query_metrics') payload: the catalog of this target."""
    return {"sampler_step_seconds": target.scrape_seconds, "max_points_per_series": MAX_POINTS,
            "metrics": [{"name": m.name, "description": m.description, "fields": list(m.fields),
                         "target": m.target or None, "series_by": list(m.series) or None}
                        for m in available(target)]}


class MetricsError(Exception):
    pass


def render(template, selector, window, pg_selector=""):
    """Fill a catalog template: ",S}" extends existing matchers, "{S}" adds them, "{P}" adds the postgres_exporter
    matchers, "{w}" is the rate window."""
    text = template.replace(",S}", f",{selector}}}" if selector else "}")
    text = text.replace("{S}", f"{{{selector}}}" if selector else "")
    text = text.replace("{P}", f"{{{pg_selector}}}" if pg_selector else "")
    return text.replace("{w}", window)


def _parse_time(value, name):
    try:
        return datetime.strptime(value, TIME_FORMAT).replace(tzinfo=timezone.utc).timestamp()
    except (TypeError, ValueError):
        raise MetricsError(f"{name} must be a UTC time in the format YYYY-MM-DD HH:mm:ss") from None


def _fmt(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime(TIME_FORMAT)


def _number(raw):
    value = float(raw)
    if not math.isfinite(value):
        return None
    return float(f"{value:.6g}")


def _int_arg(args, key):
    value = args.get(key)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or int(value) != value:
        raise MetricsError(f"{key} must be an integer")
    return int(value)


class PrometheusMetrics:
    def __init__(self, target, opener=None, max_chars=MODEL_RESULT_MAX_CHARS):
        self.target = target
        self.open = opener or urllib.request.urlopen
        self.max_chars = max_chars

    # ---- request -------------------------------------------------------------------------
    def _window(self, args):
        step_arg = _int_arg(args, "step_seconds")
        scrape = self.target.scrape_seconds
        if step_arg is not None and (step_arg <= 0 or step_arg % scrape):
            raise MetricsError(f"step_seconds must be a positive multiple of the sampler step ({scrape} s)")
        step = step_arg or scrape
        start, end = args.get("start_timestamp"), args.get("end_timestamp")
        if (start is None) != (end is None):
            raise MetricsError("start_timestamp and end_timestamp must be provided together")
        if start is not None:
            start, end = _parse_time(start, "start_timestamp"), _parse_time(end, "end_timestamp")
            if end <= start:
                raise MetricsError("end_timestamp must be after start_timestamp")
        else:
            limit = _int_arg(args, "limit")
            limit = DEFAULT_LIMIT if limit is None else limit
            if not 1 <= limit <= MAX_POINTS:
                raise MetricsError(f"limit must be between 1 and {MAX_POINTS}")
            end = (time.time() // step) * step
            start = end - (limit - 1) * step
        points = int((end - start) // step) + 1
        if points > MAX_POINTS:
            need = math.ceil((end - start) / (MAX_POINTS - 1) / scrape) * scrape
            raise MetricsError(f"the window has {points} points at step {step} s (at most {MAX_POINTS}); "
                               f"use step_seconds >= {need} or narrow the window")
        return start, end, step

    def _selector(self, metric, target_value):
        base = self.target.pg_selector if metric.source == "postgres" else self.target.node_selector
        matchers = [base] if base else []
        if target_value is not None:
            if not metric.target:
                raise MetricsError(f"{metric.name} does not take a target")
            if not isinstance(target_value, str) or not _TARGET_VALUE.match(target_value):
                raise MetricsError("target must be a table name, schema.table or a queryid")
            if metric.target == "relation":
                schema, _, rel = target_value.rpartition(".")
                matchers.append(f'relname="{rel}"')
                if schema:
                    matchers.append(f'schemaname="{schema}"')
            else:
                matchers.append(f'queryid="{target_value}"')
        return ",".join(matchers)

    def _query_range(self, promql, start, end, step):
        params = urllib.parse.urlencode({"query": promql, "start": start, "end": end, "step": step})
        url = f"{self.target.prometheus_url}/api/v1/query_range?{params}"
        try:
            with self.open(url, timeout=HTTP_TIMEOUT_SECONDS) as response:
                body = json.loads(response.read())
        except urllib.error.HTTPError as exc:
            try:
                detail = json.loads(exc.read()).get("error", "")
            except (ValueError, AttributeError):
                detail = ""
            raise MetricsError(f"metrics source returned HTTP {exc.code} {detail}".strip()) from None
        except (urllib.error.URLError, OSError, ValueError) as exc:
            raise MetricsError(f"metrics source unreachable: {type(exc).__name__}") from None
        if body.get("status") != "success":
            raise MetricsError(f"metrics source error: {body.get('error', 'unknown')}")
        return body["data"]["result"]

    # ---- tool --------------------------------------------------------------------------------
    def query(self, args):
        try:
            return self._query(args)
        except MetricsError as exc:
            return {"status": "error", "error": str(exc)}

    def _query(self, args):
        metric = BY_NAME.get(args.get("metric_type"))
        if metric is None or metric not in available(self.target):
            names = ", ".join(m.name for m in available(self.target))
            raise MetricsError(f"unknown metric_type {args.get('metric_type')!r}; available: {names}")
        start, end, step = self._window(args)
        selector = self._selector(metric, args.get("target"))
        window = f"{max(step, 4 * self.target.scrape_seconds)}s"
        series = {}
        for field, template in metric.fields.items():
            if "{P}" in template and not self.target.pg_selector:
                continue  # unscoped, it would sum every database the Prometheus scrapes into this target's series
            promql = render(template, selector, window, self.target.pg_selector)
            if metric.target == "queryid" and args.get("target") is None:
                busiest = render(metric.fields["exec_ms_per_sec"], selector, window)
                promql = f"({promql}) and on (queryid) topk(10, {busiest})"
            for item in self._query_range(promql, start, end, step):
                labels = item["metric"]
                key = ".".join(labels.get(label, "") for label in metric.series) if metric.series else metric.source
                series.setdefault(key, {})[field] = {float(ts): _number(v) for ts, v in item["values"]}
        if not series:
            hint = (f"; host metrics need node_exporter, use {HOST_FALLBACK[metric.name]} for the database server"
                    if metric.name in HOST_FALLBACK else "")
            raise MetricsError(f"no samples for {metric.name} between {_fmt(start)} and {_fmt(end)}; the exporter "
                               f"may not cover this window or entity{hint}")
        grid = sorted({ts for entry in series.values() for values in entry.values() for ts in values})
        rows = {key: {"timestamps": [_fmt(ts) for ts in grid],
                      **{field: [entry.get(field, {}).get(ts) for ts in grid] for field in metric.fields
                         if field in entry}}
                for key, entry in series.items()}
        head = {"status": "success", "metric": metric.name, "kind": "series", "source": "prometheus",
                "window": {"requested_start": _fmt(start), "requested_end": _fmt(end), "step_seconds": step}}
        first = next(iter(metric.fields))
        return _fit(head, _ranked(rows, first), first, self.max_chars, can_target=bool(metric.target))


def _latest(values):
    return next((v for v in reversed(values) if v is not None), None)


def _ranked(rows, field):
    """Series ordered by their latest value of `field`, highest first (missing values last, then by name)."""
    def key(item):
        latest = _latest(item[1].get(field, []))
        return (latest is None, -(latest or 0.0), item[0])
    return dict(sorted(rows.items(), key=key))


def _fit(head, rows, field, max_chars, can_target=True):
    """Keep at most MAX_SERIES series, then drop series or the oldest points until the result fits max_chars.
    The hint names target only for a metric that takes one."""
    keep_series = min(len(rows), MAX_SERIES)
    points = len(next(iter(rows.values()))["timestamps"])
    keep_points = points
    while True:
        kept = {key: {name: values[-keep_points:] for name, values in entry.items()}
                for key, entry in list(rows.items())[:keep_series]}
        notes = {}
        if keep_series < len(rows):
            notes.update(series_total=len(rows), series_omitted=len(rows) - keep_series)
        if keep_series < len(rows) or keep_points < points:
            hints = []
            if keep_series < len(rows):
                hints.append(f"only the {keep_series} series with the highest latest {field} are shown"
                             + ("; pass target to select another entity" if can_target else ""))
            if keep_points < points:
                hints.append("the oldest points were dropped; narrow the start_timestamp/end_timestamp window or "
                             "increase step_seconds")
            notes.update(truncated=True, truncation_hint="; ".join(hints).capitalize() + ".")
        result = {**head, **notes, "series": kept}
        size = json_chars(result)
        if size <= max_chars or (keep_series == 1 and keep_points == 1):
            return result
        if keep_points > 1 and (keep_points > 12 or keep_series == 1):
            keep_points = max(1, keep_points * max_chars // size)  # proportional, then re-measure
        else:
            keep_series = max(1, min(keep_series - 1, keep_series * max_chars // size))
