"""Common report v1.1: lossless source snapshots and explicit availability.

No model call, SQL execution, diagnostic reclassification or deployment occurs here.
"""
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from rewrite.core.models import Proposal, ReportDecision

Availability = Literal["ok", "partial", "not_collected", "failed", "not_applicable"]
Environment = Literal["production", "staging", "unknown"]
Route = Literal["tuning_agent", "ops_report", "human_review", "closed"]


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Section(Contract):
    status: Availability = "not_collected"
    reason: str | None = None
    evidence_refs: list[str] = Field(default_factory=list)
    unresolved_refs: list[str] = Field(default_factory=list)


class Correlation(Contract):
    diagnosis_id: str | None = None
    query_check_id: str | None = None
    rewrite_handoff_id: str | None = None
    client_ref: str | None = None
    request_hash: str | None = None


class TraceAgent(Contract):
    name: Literal["monitoring", "query_check", "rewrite", "verification"]
    model: str | None = None
    prompt_version: str | None = None
    usage: dict[str, Any] | None = None


class Trace(Contract):
    agents: list[TraceAgent] = Field(default_factory=list)


class Entry(Contract):
    type: Literal["incident", "query_check"]
    target_id: str = Field(min_length=1)
    environment: Environment = "unknown"
    test_stage: str | None = None
    alert: dict[str, Any] | None = None
    intent: str | None = None


class Conclusion(Section):
    headline: str = Field(min_length=1)
    problem_class: str | None = None
    location: str | None = None
    primary_cause: dict[str, Any] | None = None
    causal_chain: list[dict[str, Any]] = Field(default_factory=list)
    alternatives: list[dict[str, Any]] | None = None
    axes: dict[str, Any] | None = None
    bottlenecks: list[dict[str, Any]] = Field(default_factory=list)


class RouteSource(Contract):
    agent: Literal["monitoring", "query_check"]
    value: str
    reasons: list[str] = Field(default_factory=list)


class Query(Contract):
    queryid: str | None = None
    sql: str | None = None
    parameters: dict[str, Any] | None = None
    parameter_state: Literal["provided", "not_required", "missing"] = "missing"
    db_user: str | None = None
    app_name: str | None = None

    @model_validator(mode="after")
    def bindings(self):
        if self.parameter_state == "missing" and self.parameters is not None:
            raise ValueError("missing bindings must be null")
        if self.parameter_state == "provided" and self.parameters is None:
            raise ValueError("provided bindings require parameters")
        if self.parameter_state == "not_required" and self.parameters != {}:
            raise ValueError("not_required bindings must be {}")
        return self


class Subject(Contract):
    kind: Literal["query", "tables", "sessions", "phenomenon"]
    queries: list[Query] = Field(default_factory=list)
    tables: list[dict[str, Any]] = Field(default_factory=list)
    sessions: list[dict[str, Any]] = Field(default_factory=list)
    phenomenon: str | None = None


class Rewrite(Section):
    decision: ReportDecision | None = None
    reason_group: str | None = None
    original_sql: str | None = None
    candidate: Proposal | None = None
    candidate_reason_source: Literal["model_proposal"] | None = None
    assessments: list[dict[str, Any]] = Field(default_factory=list)
    checks: list[dict[str, Any]] = Field(default_factory=list)


class OpsActions(Section):
    items: list[dict[str, Any]] = Field(default_factory=list)


class Verification(Section):
    level: Literal["not_run", "result_compared", "proven"] = "not_run"
    outcome: Literal["not_run", "unavailable", "unknown", "failed", "passed", "rejected_response"] = "not_run"
    semantics: Literal["passed", "failed", "unknown"] | None = None
    method: Literal["rule_proof", "formal_proof", "result_comparison", "not_run"] | None = None
    scope: Literal["current_dataset", "external_proof"] | None = None
    evidence_ref: str | None = None


class Performance(Section):
    measurement: Literal["not_run", "estimated_only", "measured"] = "not_run"
    accepted: bool = False
    original_ms: float | None = Field(default=None, ge=0)
    candidate_ms: float | None = Field(default=None, ge=0)
    evidence_ref: str | None = None
    # Existing handoff has no repeated statistics or environment: do not invent them.
    conditions: dict[str, Any] | None = None
    stats: dict[str, Any] | None = None
    original_observation: dict[str, Any] | None = None


class PlanCheck(Section):
    result: Literal["match", "differs", "unavailable"] | None = None


class Impact(Section):
    affected_queries: list[dict[str, Any]] = Field(default_factory=list)
    index_estimate: dict[str, Any] | None = None
    apply_sql: str | None = None
    rollback_sql: str | None = None


class SavingsEstimate(Section):
    value_ms: float | None = None
    formula: str | None = None
    calls_period: dict[str, Any] | None = None
    basis: Literal["measured", "estimated", "assumption"] | None = None


class EnvironmentComparison(Section):
    rows: list[dict[str, Any]] = Field(default_factory=list)


class Evidence(Contract):
    id: str = Field(min_length=1)
    kind: str
    source_ref: str | None = None
    observed_at: AwareDatetime | None = None
    time_basis: Literal["handoff_creation", "report_observation", "tool_observation", "case_approval", "verification_observation", "unknown"] = "unknown"
    validated_for_request: bool | None = None
    environment: Environment = "unknown"
    data: dict[str, Any]
    detail_uri: str | None = None


class ApprovalTarget(Contract):
    kind: Literal["rewrite_sql", "index_ddl", "statistics", "config"]
    target_hash: str = Field(pattern=r"^sha256:[0-9a-f]{64}$")
    report_version: int = Field(ge=1)
    verified: bool


class Report(Contract):
    schema_version: Literal["1.1"] = "1.1"
    report_id: str = Field(min_length=1)
    report_version: int = Field(ge=1)
    created_at: AwareDatetime
    correlation: Correlation = Field(default_factory=Correlation)
    trace: Trace = Field(default_factory=Trace)
    entry: Entry
    conclusion: Conclusion
    # Upstream diagnosis route, NOT an instruction to execute Rewrite again.
    next_route: Route
    route_source: RouteSource
    subject: Subject
    rewrite: Rewrite = Field(default_factory=Rewrite)
    ops_actions: OpsActions = Field(default_factory=OpsActions)
    verification: Verification = Field(default_factory=Verification)
    performance: Performance = Field(default_factory=Performance)
    prod_plan_check: PlanCheck = Field(default_factory=PlanCheck)
    impact: Impact = Field(default_factory=Impact)
    savings_estimate: SavingsEstimate = Field(default_factory=SavingsEstimate)
    environment_comparison: EnvironmentComparison = Field(default_factory=EnvironmentComparison)
    rule_advisories: list[dict[str, Any]] = Field(default_factory=list)
    unverified: list[dict[str, Any]] = Field(default_factory=list)
    dependency_errors: list[dict[str, Any]] = Field(default_factory=list)
    evidence: list[Evidence] = Field(default_factory=list)
    approval_target: ApprovalTarget | None = None
    constraints: dict[str, Any] = Field(default_factory=lambda: {
        "approval": "pending", "applied": False, "may_override_rewrite_decision": False,
        "contains_internal_data": True, "sanitize_before_external_model": True})

    @model_validator(mode="after")
    def consistent(self):
        ids = [e.id for e in self.evidence]
        if len(ids) != len(set(ids)):
            raise ValueError("duplicate report evidence id")
        refs = set(ids)

        def check(value):
            if isinstance(value, dict):
                for key, child in value.items():
                    if key == "evidence_refs" and not set(child) <= refs:
                        raise ValueError("unresolved report evidence reference")
                    if key == "evidence_ref" and child and child not in refs:
                        raise ValueError("unresolved report evidence reference")
                    if key not in {"data", "original_observation"}:
                        check(child)
            elif isinstance(value, list):
                for child in value:
                    check(child)
        check(self.model_dump())
        v, p, r = self.verification, self.performance, self.rewrite
        if v.outcome == "passed" and (v.level == "not_run" or not v.evidence_ref or not v.scope):
            raise ValueError("accepted verification requires evidence and scope")
        if p.accepted and (v.outcome != "passed" or p.measurement == "not_run"):
            raise ValueError("accepted performance requires accepted verification")
        if p.original_ms is not None or p.candidate_ms is not None:
            if not p.accepted or p.measurement != "measured" or not p.evidence_ref:
                raise ValueError("comparison ms require accepted measured evidence")
            if p.original_ms is None or p.candidate_ms is None:
                raise ValueError("comparison requires both execution times")
        if r.decision and bool(r.candidate) != (r.decision.status != "report_only"):
            raise ValueError("rewrite decision and candidate presence disagree")
        if r.decision and r.decision.status == "candidate_ready" and v.outcome != "passed":
            raise ValueError("ready candidate requires accepted verification")
        if self.constraints.get("applied") is not False or self.constraints.get("approval") != "pending":
            raise ValueError("report generation cannot apply or approve a change")
        if self.approval_target:
            target = self.approval_target
            if target.report_version != self.report_version:
                raise ValueError("approval target must identify this report version")
            if target.kind == "rewrite_sql":
                if not r.candidate or target.verified != (r.decision.status == "candidate_ready"):
                    raise ValueError("approval target must match the actual candidate state")
            elif not any(a.get("sql") for a in self.ops_actions.items):
                raise ValueError("operation approval requires concrete SQL")
        return self
