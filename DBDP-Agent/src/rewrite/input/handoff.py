"""Monitoring Agent -> backend -> rewrite, Notion handoff 0.1.

Declared extensions of explain_plan remain intact. No statistical observation is
promoted to a schema constraint. No parameter string is coerced or interpolated.
"""
from typing import Any, Literal

from pydantic import AwareDatetime, ConfigDict, Field, field_validator, model_validator

from rewrite.core.models import Contract


class HandoffContract(Contract):
    # Incoming 0.x handoffs may add fields; output and service contracts stay strict.
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)

Issue = Literal["stale_statistics", "missing_index", "implicit_cast", "plan_regression",
                "data_skew", "sort_spill", "deep_offset", "inefficient_sql", "other"]


class SampleParams(HandoffContract):
    values: list[str]
    source: Literal["pg_stat_activity", "pg_log", "request"]
    observed_at: AwareDatetime
    evidence_id: str | None = None


class Query(HandoffContract):
    queryid: str
    query_text: str | None = Field(max_length=100_000)
    param_count: int = Field(ge=0)
    sample_params: list[SampleParams]

    @field_validator("queryid")
    @classmethod
    def int64(cls, value):
        import re
        if not re.fullmatch(r"-?(0|[1-9][0-9]*)", value) or not -(2**63) <= int(value) < 2**63:
            raise ValueError("queryid must be a signed int64 string")
        return value

    @model_validator(mode="after")
    def counts(self):
        from rewrite.tools.sql import parameter_count
        if self.query_text is not None and parameter_count(self.query_text) != self.param_count:
            raise ValueError("param_count does not match SQL placeholders")
        if any(len(sample.values) != self.param_count for sample in self.sample_params):
            raise ValueError("sample_params values must match param_count")
        return self


class Target(HandoffContract):
    target_id: str = Field(min_length=1)
    environment: Literal["production", "staging"]
    allow_explain_analyze: bool
    server_version: str | None = None


class Evidence(HandoffContract):
    id: str = Field(min_length=1)
    source: str
    claim: str


class RuntimeStats(HandoffContract):
    calls: int = Field(ge=0)
    rows: int = Field(ge=0)
    mean_ms: float = Field(ge=0)
    max_ms: float = Field(ge=0)
    shared_blks_hit: int = Field(ge=0)
    shared_blks_read: int = Field(ge=0)
    temp_blks_written: int = Field(ge=0)
    stats_since: AwareDatetime
    observed_at: AwareDatetime

    @model_validator(mode="after")
    def interval(self):
        if self.stats_since > self.observed_at:
            raise ValueError("stats_since must not follow observed_at")
        return self


class PlanNode(HandoffContract):
    # explain_plan contains additional node-specific and truncation fields.
    model_config = ConfigDict(extra="allow", allow_inf_nan=False)
    id: int
    parent: int | None
    node: str
    relation: str | None = None
    conditions: dict[str, str] | None = None
    est_rows: float | None = Field(default=None, ge=0)
    actual_rows: float | None = Field(default=None, ge=0)
    loops: float | None = Field(default=None, ge=0)
    total_ms: float | None = Field(default=None, ge=0)


class Plan(HandoffContract):
    model_config = ConfigDict(extra="allow", allow_inf_nan=False)
    mode: Literal["estimated", "measured"]
    generic_plan: bool
    params_used: list[str] | None
    source: Literal["agent", "handoff"]
    evidence_id: str
    nodes: list[PlanNode]

    @model_validator(mode="after")
    def structure(self):
        ids = [node.id for node in self.nodes]
        if len(ids) != len(set(ids)):
            raise ValueError("plan node IDs must be unique")
        parents = {node.id: node.parent for node in self.nodes}
        for node in self.nodes:
            seen = {node.id}
            parent = node.parent
            while parent is not None:
                if parent in seen:
                    raise ValueError("plan nodes must not contain cycles")
                seen.add(parent)
                parent = parents.get(parent)
        if self.generic_plan and (self.mode == "measured" or self.params_used is not None):
            raise ValueError("generic plan cannot contain measured or bound parameter evidence")
        return self


class Index(HandoffContract):
    name: str
    definition: str


class UsedColumn(HandoffContract):
    name: str
    type: str
    null_frac: float | None = Field(ge=0, le=1)
    n_distinct: float | None
    correlation: float | None = Field(ge=-1, le=1)


class Table(HandoffContract):
    name: str
    rows_estimate: float = Field(ge=-1)
    total_bytes: int = Field(ge=0)
    last_analyze: AwareDatetime | None
    last_autoanalyze: AwareDatetime | None
    n_mod_since_analyze: int = Field(ge=0)
    indexes: list[Index]
    columns_used: list[UsedColumn]

    @field_validator("name")
    @classmethod
    def valid_relation(cls, value):
        qualified_name(value)
        return value


class Schema(HandoffContract):
    tables: list[Table]


class Missing(HandoffContract):
    field: str
    reason: str


class MonitoringHandoff(HandoffContract):
    handoff_version: str
    diagnosis_id: str = Field(min_length=1)
    created_at: AwareDatetime
    query: Query
    target: Target
    issue: Issue
    confidence: Literal["high", "medium", "low"]
    reason: str
    evidence: list[Evidence]
    unverified: list[str]
    runtime_stats: RuntimeStats | None
    plan: Plan | None
    schema_info: Schema | None = Field(alias="schema")
    missing: list[Missing]
    # The Monitoring diagnosis this handoff came from ({report, route, tool_evidence}), for the report only.
    # Rewrite never reads it: it stays out of the model input and the case search (see dump()).
    diagnosis: dict[str, Any] | None = None

    @field_validator("diagnosis")
    @classmethod
    def tool_metadata_only(cls, value):
        # Rewrite records the handoff as given, so observed rows must not ride along (legacy `result` snapshots).
        if value is None:
            return None
        from monitoring_agent.core.evidence import tool_metadata
        tools = value.get("tool_evidence", [])
        if not isinstance(tools, list) or not all(isinstance(t, dict) and {"id", "tool"} <= t.keys() for t in tools):
            raise ValueError("diagnosis.tool_evidence must list tool records with id and tool")
        return {**value, "tool_evidence": [tool_metadata(t) for t in tools]}

    @field_validator("handoff_version")
    @classmethod
    def compatible_version(cls, value):
        import re
        # Compatible 0.x revisions add fields; changed required semantics need a
        # major-version adapter. Unknown required enum values still fail validation.
        match = re.fullmatch(r"0\.([0-9]+)(?:\.[0-9]+)?", value)
        if not match or int(match[1]) < 1:
            raise ValueError("unsupported handoff version; expected compatible 0.x")
        return value


def select_parameters(handoff):
    """Choose the plan's actual parameter sample, otherwise the latest real sample."""
    query = handoff.query
    if query.param_count == 0:
        return {}, None
    samples = sorted(query.sample_params, key=lambda item: item.observed_at, reverse=True)
    if handoff.plan and not handoff.plan.generic_plan and handoff.plan.params_used is not None:
        samples = [s for s in samples if s.values == handoff.plan.params_used]
    if not samples:
        return None, None
    selected = samples[0]
    return {str(index + 1): value for index, value in enumerate(selected.values)}, selected


def qualified_name(name):
    import re
    from pglast import parse_sql
    from pglast.ast import RangeVar
    identifier = r'(?:[^\W\d][\w$]*|"(?:[^"]|"")+")'
    if not re.fullmatch(identifier + r'\.' + identifier, name, flags=re.UNICODE):
        raise ValueError("schema table name must be a qualified relation")
    statement = parse_sql("SELECT 1 FROM " + name)
    if len(statement) != 1:
        raise ValueError("invalid table name")
    stmt = statement[0].stmt
    sources = stmt.fromClause or ()
    if len(sources) != 1 or not isinstance(sources[0], RangeVar) or not sources[0].schemaname:
        raise ValueError("schema table name must be a qualified relation")
    return sources[0].schemaname, sources[0].relname


def postgres_plan(plan):
    """Adapt compact nodes without multiplying loops or inventing missing times."""
    if plan is None:
        return {}
    nodes, parents = {}, {}
    mapping = {"node": "Node Type", "relation": "Relation Name", "est_rows": "Plan Rows",
        "actual_rows": "Actual Rows", "loops": "Actual Loops", "total_cost": "Total Cost",
        "shared_read": "Shared Read Blocks", "shared_hit": "Shared Hit Blocks",
        "temp_read": "Temp Read Blocks", "temp_written": "Temp Written Blocks",
        "sort_space": "Sort Space Type", "sort_method": "Sort Method", "hash_batches": "Hash Batches",
        "rows_removed_by_filter": "Rows Removed by Filter"}
    for item in plan.nodes:
        data = item.model_dump(exclude_none=True)
        if plan.mode == "estimated":
            for key in ("actual_rows", "loops", "total_ms", "shared_read", "shared_hit", "temp_read",
                        "temp_written", "sort_space", "sort_method", "hash_batches", "rows_removed_by_filter"):
                data.pop(key, None)
        node = {destination: data[key] for key, destination in mapping.items() if key in data}
        # compact total_ms already includes loops; keep its original name and unit.
        if plan.mode == "measured" and item.total_ms is not None:
            node["Handoff Total Time ms (all loops)"] = item.total_ms
        node["Handoff Node ID"] = item.id
        if item.conditions:
            node["Handoff Conditions"] = item.conditions
        nodes[item.id], parents[item.id] = node, item.parent
    roots = []
    for key, node in nodes.items():
        parent = parents[key]
        if parent in nodes:
            nodes[parent].setdefault("Plans", []).append(node)
        else:
            roots.append(node)
    # Preserve forests/subplans rather than silently choosing the first root.
    result = {"Plan": roots[0] if len(roots) == 1 else {"Node Type": "Handoff roots", "Plans": roots}}
    return result


def metrics(handoff):
    values = {}
    if handoff.runtime_stats:
        runtime = handoff.runtime_stats
        values.update({"runtime." + key: value for key, value in runtime.model_dump().items()
                       if type(value) in (int, float)})
        if runtime.calls:
            values["runtime.rows_per_call"] = runtime.rows / runtime.calls
    if handoff.plan:
        prefix = "plan." + handoff.plan.mode
        if handoff.plan.generic_plan:
            prefix += ".generic"
        for node in handoff.plan.nodes:
            for key, value in node.model_dump().items():
                if handoff.plan.mode == "estimated" and key not in {"est_rows", "total_cost", "workers_planned"}:
                    continue
                if type(value) in (int, float) and key not in {"id", "parent", "depth"}:
                    values[f"{prefix}.node.{node.id}.{key}"] = value
    if handoff.schema_info:
        for table in handoff.schema_info.tables:
            for key in ("rows_estimate", "total_bytes", "n_mod_since_analyze"):
                value = getattr(table, key)
                if value >= 0:
                    values[f"schema.{table.name}.{key}"] = value
    return values
