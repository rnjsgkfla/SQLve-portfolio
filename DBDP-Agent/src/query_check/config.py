"""Settings of the query check server (environment variables, QUERY_CHECK_*).

Targets are the same config/targets.toml as the monitoring agent (monitoring_agent.config.load_targets): one place
to register a database, its Prometheus and its log directory.
"""
import os
from dataclasses import dataclass
from pathlib import Path

from monitoring_agent.config import Target, load_targets
from monitoring_agent.core.llm import EFFORTS, ModelConfig


@dataclass(frozen=True)
class Settings:
    api_key: str
    targets: dict
    data_dir: Path
    mock: bool
    max_concurrent: int = 4
    measure_timeout_ms: int = 60_000  # statement timeout of the one staging EXPLAIN ANALYZE per check
    latency_target_ms: int = 1000     # target when the request gives none (backend serviceProfile.slaMs default)

    @classmethod
    def from_env(cls):
        mock = os.environ.get("QUERY_CHECK_MOCK", "0") == "1"
        path = os.environ.get("QUERY_CHECK_TARGETS", "config/targets.toml")
        if Path(path).exists():
            targets = load_targets(path)
        elif mock:
            targets = {"staging-pg18": Target("staging-pg18", "UNUSED_IN_MOCK", "staging", True)}
        else:
            raise RuntimeError(f"targets file {path} not found (set QUERY_CHECK_TARGETS)")
        api_key = os.environ.get("QUERY_CHECK_API_KEY", "")
        if not api_key:
            raise RuntimeError("QUERY_CHECK_API_KEY (the X-API-Key the backend sends) is not set")
        return cls(api_key=api_key, targets=targets, mock=mock,
                   data_dir=Path(os.environ.get("QUERY_CHECK_DATA_DIR", "var/query_check")),
                   max_concurrent=int(os.environ.get("QUERY_CHECK_MAX_CONCURRENT", "4")),
                   measure_timeout_ms=int(os.environ.get("QUERY_CHECK_MEASURE_TIMEOUT_MS", "60000")),
                   latency_target_ms=int(os.environ.get("QUERY_CHECK_LATENCY_TARGET_MS", "1000")))


def model_config():
    config = ModelConfig(model=os.environ.get("QUERY_CHECK_MODEL", ModelConfig.model),
                         effort=os.environ.get("QUERY_CHECK_REASONING_EFFORT", ModelConfig.effort),
                         api_key=os.environ.get("OPENAI_API_KEY", ""))
    if config.effort not in EFFORTS:
        raise RuntimeError(f"QUERY_CHECK_REASONING_EFFORT must be one of {sorted(EFFORTS)}")
    return config
