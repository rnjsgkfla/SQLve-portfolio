"""Versioned contracts shared with upstream agents and assumed external services."""
from typing import Any, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, PrivateAttr, model_validator


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class UpstreamReport(Contract):
    source: Literal["query_check", "monitoring"]
    report_id: str = Field(min_length=1)
    target_id: str = Field(min_length=1)
    observed_at: AwareDatetime
    sql: str = Field(min_length=1, max_length=100_000)
    parameters: dict[str, Any] = Field(default_factory=dict)
    # Keep the original agent-specific report intact, including its evidence IDs.
    report: dict[str, Any]


class RewriteRequest(Contract):
    version: Literal["1"] = "1"
    reports: list[UpstreamReport] = Field(min_length=1, max_length=2)
    client_ref: str | None = None

    @model_validator(mode="after")
    def consistent(self):
        first = self.reports[0]
        from rewrite.tools.sql import request_hash
        identity = request_hash(first.target_id, first.sql, first.parameters)
        if len({r.source for r in self.reports}) != len(self.reports):
            raise ValueError("one report per source is allowed")
        for report in self.reports:
            if request_hash(report.target_id, report.sql, report.parameters) != identity:
                raise ValueError("reports must refer to the same target, SQL and parameters; split multi-query reports")
        return self


class Relation(Contract):
    schema_name: str = Field(min_length=1)
    table: str = Field(min_length=1)

    def key(self):
        return self.schema_name, self.table


class Column(Contract):
    name: str
    data_type: str
    nullable: bool | None


class TableSchema(Relation):
    columns: list[Column]
    unique_keys: list[list[str]] | None = Field(default_factory=list)
    # Complete index definitions, not just their names.
    indexes: list[str] = Field(default_factory=list)


class SchemaSnapshot(Contract):
    target_id: str
    schema_revision: str | None
    observed_at: AwareDatetime
    tables: list[TableSchema]
    origin: Literal["live", "upstream"] = "live"
    freshness: Literal["live", "stale"] | None = None


class SchemaCompatibility(Contract):
    target_id: str
    schema_revision: str
    baseline_schema_revision: str
    relations: list[Relation]
    compatible: bool


class Inspection(Contract):
    target_id: str
    request_hash: str
    snapshot_id: str = Field(min_length=1)
    observed_at: AwareDatetime
    schema_revision: str | None
    db_version: str | None
    # Tool server resolves search_path, CTEs, views and actual object dependencies.
    bindings_verified: bool | None
    relations: list[Relation] = Field(min_length=1)
    estimated_plan: dict[str, Any]
    measured_plan: dict[str, Any] | None = None
    metrics: dict[str, float] = Field(default_factory=dict)
    bottlenecks: list[str] = Field(default_factory=list)
    # None means not observed, rather than no blocking.
    blocking_pids: list[int] | None = None
    primary_wait: Literal["lock", "query", "other", "unknown"] = "unknown"
    origin: Literal["live", "handoff", "query_check"] = "live"


class ContextSupplement(Contract):
    target_id: str
    request_hash: str
    snapshot_id: str
    observed_at: AwareDatetime
    schema_revision: str | None = None
    db_version: str | None = None
    bindings_verified: bool | None = None
    metrics: dict[str, float] = Field(default_factory=dict)
    schema_info: SchemaSnapshot | None = Field(default=None, alias="schema")
    plan: dict[str, Any] | None = None


class Requirement(Contract):
    # column_type: one column must exist with this type. Cases that declare it for every relation can be
    # reused on other targets whose live schema satisfies all requirements.
    kind: Literal["not_null", "unique_key", "index", "column_type"]
    relation: Relation
    columns: list[str] = Field(default_factory=list)
    index_definition: str | None = None
    data_type: str | None = None

    @model_validator(mode="after")
    def complete(self):
        if self.kind == "index" and not self.index_definition:
            raise ValueError("index requirement needs index_definition")
        if self.kind != "index" and not self.columns:
            raise ValueError("column requirement needs columns")
        if self.kind == "column_type" and (len(self.columns) != 1 or not (self.data_type or "").strip()):
            raise ValueError("column_type requirement needs one column and data_type")
        if self.kind != "column_type" and self.data_type is not None:
            raise ValueError("data_type is only for column_type requirements")
        return self


class MetricRange(Contract):
    metric: str
    minimum: float = Field(ge=0)
    maximum: float = Field(ge=0)

    @model_validator(mode="after")
    def ordered(self):
        if self.minimum > self.maximum:
            raise ValueError("minimum must not exceed maximum")
        return self


class ApprovedCase(Contract):
    case_id: str = Field(min_length=1)
    # Target (default or connection ID) that approved the case; schema_revision is numbered within it.
    target_id: str
    # DB identifier shared by targets of the same physical DB. Lets the case outlive its connection.
    db_key: str | None = Field(default=None, min_length=1)
    approval_status: Literal["approved", "revoked", "pending"]
    approved_by: str | None = None
    approved_at: AwareDatetime | None = None
    valid_until: AwareDatetime | None = None
    original_sql: str
    tuned_sql: str
    original_parameters: dict[str, Any] = Field(default_factory=dict)
    scope: Literal["exact_sql", "same_template"]
    schema_revision: str
    db_version: str
    relations: list[Relation] = Field(min_length=1)
    strategy: str = Field(min_length=1)
    explanation: str
    bottlenecks: list[str] = Field(min_length=1)
    requirements: list[Requirement] = Field(default_factory=list)
    # No global row-ratio threshold: each approved case supplies its own envelope.
    metric_ranges: list[MetricRange] = Field(min_length=1)
    semantic_notes: str = Field(min_length=1)


class CaseMatch(Contract):
    score: float = Field(ge=-1, le=1)
    case: ApprovedCase


class SearchResult(Contract):
    embedding_model: str
    dimensions: int = Field(gt=0)
    matches: list[CaseMatch]
    # The requesting target's DB identifier and the targets that share it.
    db_key: str | None = None
    db_targets: list[str] = Field(default_factory=list)


class Check(Contract):
    name: str
    status: Literal["pass", "fail", "unknown"]
    reason: str
    evidence: list[str] = Field(default_factory=list)


class Proposal(Contract):
    case_id: str
    sql: str = Field(min_length=1, max_length=100_000)
    reason: str = Field(min_length=1, max_length=4000)


class Verification(Contract):
    target_id: str
    request_hash: str
    candidate_hash: str
    snapshot_id: str
    observed_at: AwareDatetime
    evidence_id: str = Field(min_length=1)
    semantics: Literal["passed", "failed", "unknown"]
    method: Literal["rule_proof", "formal_proof", "result_comparison", "not_run"]
    reason: str
    candidate_plan: dict[str, Any] | None = None
    performance: Literal["not_run", "estimated_only", "measured"] = "not_run"
    # A measured comparison is scoped to the request, not a general speed guarantee.
    original_ms: float | None = Field(default=None, gt=0)
    candidate_ms: float | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def measured_times(self):
        if self.performance == "measured" and (self.original_ms is None or self.candidate_ms is None):
            raise ValueError("measured performance needs both execution times")
        return self


class CaseAssessment(Contract):
    case_id: str
    retrieval_score: float
    checks: list[Check]


class VerifiedCandidate(Contract):
    proposal: Proposal
    verification: Verification


class ReportCorrelation(Contract):
    target_id: str
    client_ref: str | None
    diagnosis_id: str | None
    queryid: str | None
    source_handoff_version: str | None


class ReportQuery(Contract):
    original_sql: str | None
    parameters: dict[str, Any] | None
    parameter_state: Literal["provided", "not_required", "missing"]
    request_hash: str | None


class ReportDecision(Contract):
    status: Literal["candidate_ready", "candidate_unverified", "report_only"]
    reason_code: str
    selected_case_id: str | None


class ReportEvidence(Contract):
    id: str
    kind: Literal["upstream_report", "upstream_evidence", "inspection", "schema", "case", "verification", "supplement"]
    source_ref: str | None
    observed_at: AwareDatetime | None
    time_basis: Literal["handoff_creation", "report_observation", "tool_observation", "case_approval", "verification_observation", "unknown"]
    # This concerns identity/current-request association, not semantic correctness.
    validated_for_request: bool | None = None
    data: dict[str, Any]


class ReportCheck(Contract):
    scope: Literal["context", "case", "verification"]
    case_id: str | None = None
    check: Check
    evidence_ids: list[str] = Field(default_factory=list)
    unresolved_refs: list[str] = Field(default_factory=list)


class ReportLimitation(Contract):
    source: Literal["upstream", "rewrite"]
    message: str
    evidence_ids: list[str] = Field(default_factory=list)


class ReportMissingField(Contract):
    field: str
    reason: str
    evidence_ids: list[str] = Field(default_factory=list)


class ReportDependencyError(Contract):
    dependency: str
    message: str
    kind: Literal["unavailable", "invalid_response"] | None = None


class ReportVerification(Contract):
    level: Literal["not_run", "result_compared", "proven"]
    outcome: Literal["not_run", "unavailable", "unknown", "failed", "passed", "rejected_response"]
    semantics: Literal["passed", "failed", "unknown"] | None
    method: Literal["rule_proof", "formal_proof", "result_comparison", "not_run"] | None
    scope: Literal["current_dataset", "external_proof"] | None
    evidence_id: str | None


class ReportPerformance(Contract):
    status: Literal["not_run", "estimated_only", "measured"]
    accepted: bool
    original_ms: float | None
    candidate_ms: float | None
    evidence_id: str | None


class ReportConstraints(Contract):
    approval: Literal["pending"] = "pending"
    applied: Literal[False] = False
    may_override_rewrite_decision: Literal[False] = False
    contains_internal_data: Literal[True] = True
    sanitize_before_external_model: Literal[True] = True


class ReportHandoff(Contract):
    """Stable machine input for a future report writer; does not invoke one."""
    version: Literal["1"] = "1"
    producer: Literal["rewrite"] = "rewrite"
    purpose: Literal["report_generation"] = "report_generation"
    handoff_id: str
    created_at: AwareDatetime
    correlation: ReportCorrelation
    query: ReportQuery
    decision: ReportDecision
    candidate: Proposal | None
    candidate_reason_source: Literal["model_proposal"] | None
    assessments: list[CaseAssessment]
    checks: list[ReportCheck]
    evidence: list[ReportEvidence]
    missing: list[ReportMissingField]
    limitations: list[ReportLimitation]
    dependency_errors: list[ReportDependencyError]
    verification: ReportVerification
    performance: ReportPerformance
    suggested_actions: list[str]
    constraints: ReportConstraints = Field(default_factory=ReportConstraints)


class RewriteResult(Contract):
    version: Literal["1"] = "1"
    status: Literal["candidate_ready", "candidate_unverified", "report_only"]
    reason_code: str
    client_ref: str | None
    target_id: str
    original_sql: str | None
    diagnosis_id: str | None = None
    queryid: str | None = None
    handoff_version: str | None = None
    candidate: Proposal | None = None
    candidates: list[VerifiedCandidate] = Field(default_factory=list)
    assessments: list[CaseAssessment] = Field(default_factory=list)
    verification: Verification | None = None
    verification_level: Literal["not_run", "result_compared", "proven"] = "not_run"
    report: dict[str, Any]
    # Additive compatibility: actual Session results always populate this field.
    report_handoff: ReportHandoff | None = None
    _report_context: Any = PrivateAttr(default=None)
    # Neither historical approval nor a proof authorizes production deployment.
    approval: Literal["pending"] = "pending"
    applied: Literal[False] = False
