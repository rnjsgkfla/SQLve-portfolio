"""Backend supplies snapshot identity; retrying this request has no side effects."""
from typing import Any, Literal

from pydantic import AwareDatetime, Field

from reporting.models import Contract, Entry


class BuildRequest(Contract):
    report_id: str = Field(min_length=1, max_length=200)
    report_version: int = Field(ge=1)
    created_at: AwareDatetime
    source_type: Literal["monitoring", "query_check", "rewrite"]
    source_id: str = Field(min_length=1, max_length=200)
    entry: Entry
    # An agent's full HTTP result or runner result; Rewrite also accepts ReportHandoff.
    payload: dict[str, Any]
    # Backend-stored execution plans (analysis path only). Accepted but not used in the
    # report; its inner shape is deliberately unchecked so backend plan changes cannot
    # block reports. Shape: DBDP-Server docs/ai-contract.md section 0-3.
    plans: dict[str, Any] | None = None
