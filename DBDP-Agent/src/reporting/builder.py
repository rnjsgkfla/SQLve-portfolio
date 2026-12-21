"""Pure report projection. Backend owns orchestration, persistence and approval."""
import math

from reporting.adapters import monitoring, query_check, rewrite
from reporting.input import BuildRequest
from reporting.models import Report


def build_report(request: BuildRequest) -> Report:
    def finite(value):
        if isinstance(value, float) and not math.isfinite(value):
            raise ValueError("non-finite source numbers are not valid report data")
        if isinstance(value, dict):
            for item in value.values():
                finite(item)
        elif isinstance(value, list):
            for item in value:
                finite(item)
    finite(request.payload)
    adapter = {"monitoring": monitoring.adapt, "query_check": query_check.adapt, "rewrite": rewrite.adapt}[request.source_type]
    try:
        return adapter(request)
    except (KeyError, TypeError, AttributeError) as exc:
        raise ValueError("source payload does not match the agent output contract") from exc
