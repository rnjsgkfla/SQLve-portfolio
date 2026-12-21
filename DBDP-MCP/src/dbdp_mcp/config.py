"""Server settings (environment variables) and the registered target databases.

Two ways to get tool sessions:
- backend (DBDP_MCP_BACKEND_URL + DBDP_MCP_BACKEND_KEY): the backend issues sessions and owns the targets' connection
  details; this server checks each token with the backend's introspect API (backend.py). The normal setup.
- local (DBDP_MCP_SERVICE_KEY + DBDP_MCP_TARGETS): this server issues sessions itself (POST /v1/sessions) for targets
  in a TOML file, in the Monitoring Agent's format (monitoring_agent.config.load_targets): each target names the
  environment variable holding its connection string. For development and tests without the backend.
Both can be on at once.
"""
import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

from monitoring_agent.config import load_targets

DEFAULT_TTL_SECONDS = 900
MAX_TTL_SECONDS = 3600
DEFAULT_MAX_CALLS = 60
MAX_MAX_CALLS = 200


@dataclass(frozen=True)
class Settings:
    service_key: str = ""   # X-Service-Key for POST /v1/sessions (local sessions); empty = local sessions off
    targets: dict = field(default_factory=dict)  # target id -> monitoring_agent.config.Target (local sessions)
    data_dir: Path = Path("var")                 # audit logs: <data_dir>/audit/<session_id>.jsonl
    public_url: str = "http://localhost:8000/mcp"  # the MCP URL returned with a local session
    backend_url: str = ""   # DBDP-Server base URL; empty = backend sessions off
    backend_key: str = ""   # X-Service-Key this server sends to the backend
    recheck_seconds: float = 30.0  # how often a backend session's token is checked again
    sweep_seconds: float = 15.0    # background sweep period (expired and backend-ended sessions); 0 = off (#45)
    log_roots: tuple = ()   # directories under which a backend target's logs.dir may lie (read_log); empty = none
    rewrite_targets: frozenset[str] = frozenset()  # permitted staging targets for local comparison sessions
    metrics_urls: tuple = ()  # Prometheus base URLs a backend target's metrics may name (query_metrics); empty = none

    @classmethod
    def from_env(cls):
        service_key = os.environ.get("DBDP_MCP_SERVICE_KEY", "")
        backend_url = os.environ.get("DBDP_MCP_BACKEND_URL", "")
        backend_key = os.environ.get("DBDP_MCP_BACKEND_KEY", "")
        if backend_url and not backend_key:
            raise RuntimeError("DBDP_MCP_BACKEND_KEY (the X-Service-Key sent to the backend) is not set")
        if not service_key and not backend_url:
            raise RuntimeError("set DBDP_MCP_BACKEND_URL/DBDP_MCP_BACKEND_KEY (sessions from the backend) or "
                               "DBDP_MCP_SERVICE_KEY/DBDP_MCP_TARGETS (local sessions)")
        log_roots = tuple(Path(r.strip()) for r in os.environ.get("DBDP_MCP_LOG_ROOTS", "").split(",") if r.strip())
        if any(not r.is_absolute() for r in log_roots):
            raise RuntimeError("DBDP_MCP_LOG_ROOTS must be absolute directories, separated by commas")
        metrics_urls = tuple(u.strip().rstrip("/") for u in os.environ.get("DBDP_MCP_METRICS_URLS", "").split(",")
                             if u.strip())
        if any(urlparse(u).scheme not in ("http", "https") or not urlparse(u).hostname for u in metrics_urls):
            raise RuntimeError("DBDP_MCP_METRICS_URLS must be http(s) URLs, separated by commas")
        targets = {}
        if service_key:
            targets_path = os.environ.get("DBDP_MCP_TARGETS", "config/targets.toml")
            if not Path(targets_path).exists():
                raise RuntimeError(f"targets file {targets_path} not found (set DBDP_MCP_TARGETS)")
            targets = load_targets(targets_path)
        rewrite_targets = frozenset(t.strip() for t in os.getenv("DBDP_MCP_REWRITE_TARGETS", "").split(",") if t.strip())
        return cls(service_key=service_key, targets=targets, rewrite_targets=rewrite_targets,
                   data_dir=Path(os.environ.get("DBDP_MCP_DATA_DIR", "var")),
                   public_url=os.environ.get("DBDP_MCP_PUBLIC_URL", "http://localhost:8000/mcp"),
                   backend_url=backend_url, backend_key=backend_key,
                   recheck_seconds=float(os.environ.get("DBDP_MCP_RECHECK_SECONDS", "30")),
                   sweep_seconds=float(os.environ.get("DBDP_MCP_SWEEP_SECONDS", "15")), log_roots=log_roots,
                   metrics_urls=metrics_urls)
