import io
import json
import urllib.error
import urllib.parse

from monitoring_agent.config import Target
from monitoring_agent.tools import metrics, schemas
from monitoring_agent.tools.limits import MODEL_RESULT_MAX_CHARS, json_chars

TARGET = Target("t", "DSN", "staging", True, prometheus_url="http://prom:9090", pg_selector='job="postgres"',
                node_selector='job="node"', scrape_seconds=15)


class FakePrometheus:
    """Answers query_range with canned series and records the PromQL it was asked."""

    def __init__(self, answer=None, error=None):
        self.queries = []
        self.answer = answer or (lambda promql, start, step: [])
        self.error = error

    def __call__(self, url, timeout):
        assert timeout == metrics.HTTP_TIMEOUT_SECONDS
        query = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
        self.queries.append(query["query"][0])
        if self.error:
            raise self.error
        start, step = float(query["start"][0]), float(query["step"][0])
        body = {"status": "success", "data": {"resultType": "matrix",
                                              "result": self.answer(query["query"][0], start, step)}}
        return io.BytesIO(json.dumps(body).encode())


def _series(labels, start, step, values):
    return {"metric": labels, "values": [[start + i * step, str(v)] for i, v in enumerate(values)]}


def _window(minutes=2):
    return {"start_timestamp": "2026-11-24 06:00:00", "end_timestamp": f"2026-11-24 06:{minutes:02d}:00"}


def test_catalog_depends_on_configured_sources():
    assert metrics.available(Target("t", "DSN")) == []
    no_node = Target("t", "DSN", prometheus_url="http://prom:9090")
    names = {m.name for m in metrics.available(no_node)}
    assert "active_connections" in names and "cpu" not in names
    assert {"cpu", "memory", "disk_io"} <= {m.name for m in metrics.available(TARGET)}
    assert [t["function"]["name"] for t in schemas.tools_for(no_node)] == [
        "query_metrics", "help", "execute_sql", "explain_plan"]
    assert [t["function"]["name"] for t in schemas.tools_for(Target("t", "DSN"))] == [
        "help", "execute_sql", "explain_plan"]


def test_render_inserts_target_matchers():
    assert metrics.render('sum(x{state="a",S})', 'job="p"', "60s") == 'sum(x{state="a",job="p"})'
    assert metrics.render('sum(x{state="a",S})', "", "60s") == 'sum(x{state="a"})'
    assert metrics.render("rate(x{S}[{w}])", 'job="p"', "60s") == 'rate(x{job="p"}[60s])'
    assert metrics.render("rate(x{S}[{w}])", "", "60s") == "rate(x[60s])"


def test_series_shape_on_the_grid():
    def answer(promql, start, step):
        if "idle in transaction" in promql:
            return [_series({}, start, step, [0, 2, 1])]
        if 'state="active"' in promql:
            return [_series({}, start, step, [3, 4, "NaN"])]
        return [_series({}, start, step, [10, 11, 12])]

    fake = FakePrometheus(answer)
    result = metrics.PrometheusMetrics(TARGET, fake).query(
        {"metric_type": "active_connections", **_window(), "step_seconds": 60})
    assert result["status"] == "success" and result["window"]["step_seconds"] == 60
    series = result["series"]["postgres"]
    assert series["timestamps"] == ["2026-11-24 06:00:00", "2026-11-24 06:01:00", "2026-11-24 06:02:00"]
    assert series["connections"] == [3.0, 4.0, None] and series["idle_in_transaction"] == [0.0, 2.0, 1.0]
    assert all('job="postgres"' in q for q in fake.queries)


def test_relation_target_and_rate_window():
    fake = FakePrometheus(lambda q, start, step: [
        _series({"schemaname": "public", "relname": "orders"}, start, step, [5, 6])])
    result = metrics.PrometheusMetrics(TARGET, fake).query(
        {"metric_type": "relation_churn", "target": "public.orders", "limit": 2})
    assert list(result["series"]) == ["public.orders"]
    assert 'relname="orders"' in fake.queries[0] and 'schemaname="public"' in fake.queries[0]
    assert "[60s]" in fake.queries[0]  # 4 x 15 s scrape interval


def test_query_stats_without_target_keeps_the_busiest_statements():
    fake = FakePrometheus()
    metrics.PrometheusMetrics(TARGET, fake).query({"metric_type": "query_stats", "limit": 3})
    assert all(q.endswith(")") and "topk(10," in q for q in fake.queries)
    fake = FakePrometheus()
    metrics.PrometheusMetrics(TARGET, fake).query({"metric_type": "query_stats", "target": "-170602", "limit": 3})
    assert all("topk" not in q and 'queryid="-170602"' in q for q in fake.queries)


def test_argument_errors_are_returned_to_the_model():
    tool = metrics.PrometheusMetrics(TARGET, FakePrometheus())
    cases = [
        ({"metric_type": "nope"}, "unknown metric_type"),
        ({"metric_type": "cpu", "start_timestamp": "2026-11-24 06:00:00"}, "must be provided together"),
        ({"metric_type": "cpu", **_window(), "step_seconds": 20}, "multiple of the sampler step (15 s)"),
        ({"metric_type": "cpu", "start_timestamp": "2026-11-20 00:00:00", "end_timestamp": "2026-11-24 00:00:00"},
         "use step_seconds >= 975"),
        ({"metric_type": "cpu", "start_timestamp": "yesterday", "end_timestamp": "today"}, "format YYYY-MM-DD"),
        ({"metric_type": "cpu", "target": "host1"}, "cpu does not take a target"),
        ({"metric_type": "locks", "limit": 0}, "limit must be between"),
        ({"metric_type": "dead_tuple_backlog", "target": 'x"}) or vector(1'}, "target must be a table name"),
        ({"metric_type": "cpu", **_window()}, "no samples for cpu"),
    ]
    for args, expected in cases:
        result = tool.query(args)
        assert result["status"] == "error" and expected in result["error"], (args, result)


def test_unreachable_source():
    fake = FakePrometheus(error=urllib.error.URLError("refused"))
    result = metrics.PrometheusMetrics(TARGET, fake).query({"metric_type": "cpu"})
    assert result == {"status": "error", "error": "metrics source unreachable: URLError"}


def _tables(count, points_values):
    return lambda q, start, step: [
        _series({"schemaname": "public", "relname": f"table_{i:03d}"}, start, step, points_values(i)) for i in range(count)]


def test_many_tables_keep_the_top_series_by_latest_value():
    fake = FakePrometheus(_tables(500, lambda i: [i, i, i]))  # 500 tables, latest value = table number
    result = metrics.PrometheusMetrics(TARGET, fake).query({"metric_type": "dead_tuple_backlog", "limit": 3})
    assert json_chars(result) <= MODEL_RESULT_MAX_CHARS
    assert result["series_total"] == 500 and result["series_omitted"] == 500 - len(result["series"])
    assert len(result["series"]) <= metrics.MAX_SERIES and list(result["series"])[0] == "public.table_499"
    assert "pass target" in result["truncation_hint"] and list(result)[-1] == "series"


def test_long_windows_drop_the_oldest_points_first():
    fake = FakePrometheus(_tables(10, lambda i: list(range(240))))
    result = metrics.PrometheusMetrics(TARGET, fake).query(
        {"metric_type": "dead_tuple_backlog", "start_timestamp": "2026-11-24 00:00:00",
         "end_timestamp": "2026-11-24 00:59:45"})
    assert json_chars(result) <= MODEL_RESULT_MAX_CHARS and result["truncated"] and "series_omitted" not in result
    kept = result["series"]["public.table_000"]
    assert kept["estimated_dead_tuples"][-1] == 239.0 and len(kept["timestamps"]) == len(kept["estimated_dead_tuples"])
    assert "oldest points" in result["truncation_hint"]


def test_small_results_are_not_marked():
    fake = FakePrometheus(_tables(3, lambda i: [1, 2]))
    result = metrics.PrometheusMetrics(TARGET, fake).query({"metric_type": "dead_tuple_backlog", "limit": 2})
    assert "truncated" not in result and len(result["series"]) == 3


def test_help_returns_the_catalog():
    tools = schemas.tools_for(TARGET)
    result = schemas.help_result(tools, "query_metrics", {"query_metrics": metrics.capabilities(TARGET)})
    catalog = {m["name"]: m for m in result["capabilities"]["metrics"]}
    assert catalog["dead_tuple_backlog"]["target"] == "relation" and catalog["cpu"]["fields"] == ["percent"]
    assert result["capabilities"]["sampler_step_seconds"] == 15


def test_cache_hit_ratio_is_not_distorted_on_a_quiet_database():
    promql = metrics.render(metrics.BY_NAME["cache_hit_ratio"].fields["percent"], 'job="p"', "60s")
    assert "clamp_min" not in promql and promql.endswith("> 0)")
    # 0.3 hits/s and 0.1 reads/s is 75 %: the denominator is the plain sum, filtered only when it is zero
    hit, read = 0.3, 0.1
    assert round(100 * hit / (hit + read)) == 75


def test_process_metrics_use_the_host_selector_and_postgres_group():
    # 2026-12-08 integration check: the cluster has no node_exporter, so cpu was always empty (DBDP-Agent#101)
    assert {"db_cpu", "db_memory", "db_disk_io"} <= {m.name for m in metrics.available(TARGET)}
    no_node = Target("t", "DSN", prometheus_url="http://prom:9090")
    assert not {"db_cpu", "db_memory", "db_disk_io"} & {m.name for m in metrics.available(no_node)}
    fake = FakePrometheus(lambda q, start, step: [_series({"groupname": "postgres"}, start, step, [0.08, 0.09, 0.1])])
    result = metrics.PrometheusMetrics(TARGET, fake).query({"metric_type": "db_cpu", **_window(), "step_seconds": 60})
    assert result["status"] == "success" and result["series"]["process"]["cores"] == [0.08, 0.09, 0.1]
    assert fake.queries == ['sum(rate(namedprocess_namegroup_cpu_seconds_total{groupname="postgres",job="node"}[60s]))']
    fake = FakePrometheus()
    metrics.PrometheusMetrics(TARGET, fake).query({"metric_type": "db_memory", **_window()})
    assert fake.queries == ['sum(namedprocess_namegroup_memory_bytes{groupname="postgres",'
                            'memtype="proportionalResident",job="node"}) / 1000000']
    # Disk reads follow the backend's disk_read (blks_read x 8 KB) on the postgres_exporter selector
    fake = FakePrometheus()
    metrics.PrometheusMetrics(TARGET, fake).query({"metric_type": "db_disk_io", **_window(), "step_seconds": 60})
    assert fake.queries == ['sum(rate(pg_stat_database_blks_read{job="postgres"}[60s])) * 8192 / 1000000',
                            'sum(rate(namedprocess_namegroup_write_bytes_total{groupname="postgres",job="node"}[60s]))'
                            ' / 1000000']


def test_empty_host_metric_points_to_the_process_metric():
    result = metrics.PrometheusMetrics(TARGET, FakePrometheus()).query({"metric_type": "cpu", **_window()})
    assert result["status"] == "error"
    assert result["error"].endswith("use db_cpu or pod_resources for the database server")
    result = metrics.PrometheusMetrics(TARGET, FakePrometheus()).query({"metric_type": "qps", **_window()})
    assert "node_exporter" not in result["error"]


def test_pod_resources_are_per_container_and_omit_fields_without_samples():
    # The pod exporter labels the DB pod with the same target as the DB exporters (DBDP-Server#226); limits and
    # restarts come from the pods API, which may be denied, so those fields can be missing.
    assert "pod_resources" in {m.name for m in metrics.available(TARGET)}
    no_node = Target("t", "DSN", prometheus_url="http://prom:9090")
    assert "pod_resources" not in {m.name for m in metrics.available(no_node)}

    def answer(query, start, step):
        if "limit" in query or "restarts" in query or "oom" in query:
            return []
        value = [0.27] if "cpu" in query else [2538.0]
        return [_series({"container": "postgres"}, start, step, value * 3),
                _series({"container": "process-exporter"}, start, step, [v / 100 for v in value] * 3)]
    fake = FakePrometheus(answer)
    result = metrics.PrometheusMetrics(TARGET, fake).query({"metric_type": "pod_resources", **_window(),
                                                             "step_seconds": 60})
    assert result["status"] == "success" and list(result["series"]) == ["postgres", "process-exporter"]
    assert set(result["series"]["postgres"]) == {"timestamps", "cpu_cores", "memory_mb"}
    assert fake.queries[0] == 'sum by (container) (k8s_pod_container_cpu_cores{job="node"})'
    # Restarts reset when the pod is recreated, so only their increase is shown (DBDP-Server#227 review)
    assert 'sum by (container) (increase(k8s_pod_container_restarts_total{job="node"}[5m]))' in fake.queries


def test_disk_reads_are_left_out_without_a_postgres_selector():
    # Unscoped, blks_read would sum every database into this target's series (DBDP-Agent#102 review)
    host_only = Target("t", "DSN", prometheus_url="http://prom:9090", node_selector='target="db-a"',
                       scrape_seconds=15)
    fake = FakePrometheus(lambda q, start, step: [_series({}, start, step, [1.0, 2.0, 3.0])])
    result = metrics.PrometheusMetrics(host_only, fake).query({"metric_type": "db_disk_io", **_window(),
                                                               "step_seconds": 60})
    assert not any("blks_read" in q for q in fake.queries)
    assert result["status"] == "success" and set(result["series"]["process"]) == {"timestamps", "write_mb_per_second"}


def test_truncation_hint_names_target_only_for_metrics_that_take_one():
    many = lambda q, start, step: [_series({"container": f"c{i}"}, start, step, [float(i)] * 3)  # noqa: E731
                                   for i in range(metrics.MAX_SERIES + 1)]
    result = metrics.PrometheusMetrics(TARGET, FakePrometheus(many)).query(
        {"metric_type": "pod_resources", **_window(), "step_seconds": 60})
    assert result["series_omitted"] == 1 and "target" not in result["truncation_hint"]
    tables = lambda q, start, step: [_series({"schemaname": "public", "relname": f"t{i}"}, start, step,  # noqa: E731
                                             [float(i)] * 3) for i in range(metrics.MAX_SERIES + 1)]
    result = metrics.PrometheusMetrics(TARGET, FakePrometheus(tables)).query(
        {"metric_type": "dead_tuple_backlog", **_window(), "step_seconds": 60})
    assert "pass target" in result["truncation_hint"]
