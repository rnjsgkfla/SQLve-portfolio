"""Server settings (environment variables) and registered target databases (TOML file).

Passwords never appear in requests or in the targets file: each target names the environment variable that
holds its connection string (spec 2, A1).
"""
import os
import re
import tomllib
from dataclasses import dataclass
from pathlib import Path

ENVIRONMENTS = ("staging", "production")
# application_name of a target's connections, by role (pg_stat_activity): "tools" is the agents' read-only tool
# connection, "measure" Query check's EXPLAIN ANALYZE connection. Target.application_name returns these; the MCP
# server overrides it to name each tool session's connections (DBDP-MCP#53).
APPLICATION_NAMES = {"tools": "monitoring_agent", "measure": "query_check_measure"}
# PromQL label matchers, e.g. instance="db1:9187",job="postgres" (spliced into every query of the target)
_SELECTOR = re.compile(r'^\s*[A-Za-z_]\w*\s*(=|!=|=~|!~)\s*"[^"\\]*"\s*(,\s*[A-Za-z_]\w*\s*(=|!=|=~|!~)\s*"[^"\\]*"\s*)*$')


@dataclass(frozen=True)
class Target:
    target_id: str
    dsn_env: str
    environment: str = "production"
    allow_explain_analyze: bool = False  # spec 6: EXPLAIN ANALYZE only on staging targets
    # query_metrics source (optional): Prometheus scraping postgres_exporter and, for host metrics, node_exporter
    prometheus_url: str = ""
    pg_selector: str = ""
    node_selector: str = ""
    scrape_seconds: int = 15
    # read_log source (optional): directory with the server's text log files (log_line_prefix starting with %m/%t)
    log_dir: str = ""
    log_glob: str = "postgresql-*.log"

    def application_name(self, role):
        """Name of this target's connection for a role in APPLICATION_NAMES ("tools" or "measure")."""
        return APPLICATION_NAMES[role]

    def dsn(self):
        value = os.environ.get(self.dsn_env)
        if not value:
            raise RuntimeError(f"environment variable {self.dsn_env} (connection string of {self.target_id}) is not set")
        return value


def load_targets(path):
    data = tomllib.loads(Path(path).read_text())
    targets = {}
    for target_id, item in (data.get("targets") or {}).items():
        environment = item.get("environment", "production")
        if environment not in ENVIRONMENTS:
            raise ValueError(f"target {target_id}: environment must be one of {ENVIRONMENTS}")
        allow = bool(item.get("allow_explain_analyze", environment == "staging"))
        if allow and environment == "production":
            raise ValueError(f"target {target_id}: EXPLAIN ANALYZE cannot be allowed on a production target")
        metrics = item.get("metrics") or {}
        logs = item.get("logs") or {}
        for key in ("pg_selector", "node_selector"):
            if metrics.get(key) and not _SELECTOR.match(metrics[key]):
                raise ValueError(f'target {target_id}: metrics.{key} must be label matchers like instance="db1:9187"')
        scrape = int(metrics.get("scrape_seconds", 15))
        if scrape <= 0:
            raise ValueError(f"target {target_id}: metrics.scrape_seconds must be positive")
        log_glob = logs.get("glob", "postgresql-*.log")
        if "/" in log_glob or ".." in log_glob:
            raise ValueError(f"target {target_id}: logs.glob is a file name pattern inside logs.dir")
        targets[target_id] = Target(
            target_id, item["dsn_env"], environment, allow,
            prometheus_url=metrics.get("prometheus_url", "").rstrip("/"), pg_selector=metrics.get("pg_selector", ""),
            node_selector=metrics.get("node_selector", ""), scrape_seconds=scrape,
            log_dir=logs.get("dir", ""), log_glob=log_glob)
    return targets


@dataclass(frozen=True)
class Settings:
    api_key: str
    targets: dict
    data_dir: Path
    mock: bool

    @classmethod
    def from_env(cls):
        mock = os.environ.get("MONITORING_AGENT_MOCK", "0") == "1"
        targets_path = os.environ.get("MONITORING_AGENT_TARGETS", "config/targets.toml")
        if Path(targets_path).exists():
            targets = load_targets(targets_path)
        elif mock:
            targets = {"staging-pg18": Target("staging-pg18", "UNUSED_IN_MOCK", "staging", True)}
        else:
            raise RuntimeError(f"targets file {targets_path} not found (set MONITORING_AGENT_TARGETS)")
        api_key = os.environ.get("MONITORING_AGENT_API_KEY", "")
        if not api_key:
            raise RuntimeError("MONITORING_AGENT_API_KEY (the X-API-Key the backend sends) is not set")
        return cls(api_key=api_key, targets=targets,
                   data_dir=Path(os.environ.get("MONITORING_AGENT_DATA_DIR", "var")), mock=mock)
