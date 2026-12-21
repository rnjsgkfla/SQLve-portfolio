"""Extended case contracts for shadow assessment only."""
from typing import Literal
from pydantic import Field, model_validator
from rewrite.core.models import Contract, Relation, ApprovedCase as PrimaryCase, CaseMatch as PrimaryMatch
from rewrite.core.aggregate_patterns import AggregateRule, CAUSES
from rewrite.core import sales_patterns

class IntegerRange(Contract):
    minimum: int = Field(strict=True)
    maximum: int = Field(strict=True)

    @model_validator(mode="after")
    def ordered(self):
        if self.minimum > self.maximum:
            raise ValueError("invalid integer range")
        return self


class PatternTarget(Relation):
    column: str = Field(min_length=1)
    data_type: Literal["int2", "int4", "int8", "smallint", "integer", "bigint"]


class PatternApproval(Contract):
    rule: Literal["OR_TO_IN", "COUNT_TO_EXISTS", "EXTREMA_DISTINCT"] | AggregateRule | sales_patterns.SalesRule
    targets: list[PatternTarget] = Field(min_length=1)
    cause: str = Field(min_length=1)
    values: IntegerRange
    # Empty by default: historical whole-query approvals grant no fragment rights.
    fragment_relations: list[Relation] = Field(default_factory=list)

    @model_validator(mode="after")
    def check_aggregate_scope(self):
        if self.fragment_relations:
            causes = {"COUNT_TO_EXISTS": "full_count_for_presence",
                      "EXTREMA_DISTINCT": "redundant_distinct_extremum",
                      "INT_TEXT_FILTER": "integer_text_roundtrip"}
            if causes.get(self.rule) != self.cause:
                raise ValueError("unsupported fragment rule or cause")
            keys = {r.key() for r in self.fragment_relations}
            if len(keys) != len(self.fragment_relations) or any(
                    t.key() not in keys or t.data_type not in {"integer", "int4"} for t in self.targets):
                raise ValueError("fragment requires explicit relations and int4 targets")
            if len({(t.key(), t.column) for t in self.targets}) != len(self.targets):
                raise ValueError("duplicate fragment target")
        if self.rule in sales_patterns.RULES:
            if self.cause != sales_patterns.CAUSES[self.rule] or len(self.targets) != 1:
                raise ValueError("sales pattern requires the approved cause and one cutoff column")
            t = self.targets[0]
            if (t.key(), t.column) != (("public", "catalog_sales"), "cs_quantity") or t.data_type not in {"integer", "int4"}:
                raise ValueError("unsupported sales cutoff column")
        if self.rule in CAUSES:
            if self.cause != CAUSES[self.rule]:
                raise ValueError("wrong cause for approved aggregate rule")
            if any(t.data_type not in {"integer", "int4"} for t in self.targets):
                raise ValueError("aggregate rules require PostgreSQL int4 keys")
            keys = [(t.key(), t.column) for t in self.targets]
            if len(keys) != len(set(keys)):
                raise ValueError("duplicate aggregate pattern target")
        return self


class ApprovedCase(PrimaryCase):
    scope: Literal["exact_sql", "same_template", "rewrite_pattern"]
    pattern: PatternApproval | None = None
    template_slots: dict[str, IntegerRange] = Field(default_factory=dict)

    @model_validator(mode="after")
    def explicit_scope(self):
        if (self.scope == "rewrite_pattern") != (self.pattern is not None):
            raise ValueError("pattern scope requires explicit pattern approval")
        if self.template_slots and self.scope != "same_template":
            raise ValueError("slot ranges are only valid on template approvals")
        if self.pattern and (self.strategy != self.pattern.rule or self.pattern.cause not in self.bottlenecks
                             or self.pattern.cause in {"inefficient_sql", "other", "unknown", "unclassified"}):
            raise ValueError("pattern needs a matching strategy and specific approved cause")
        return self


class CaseMatch(PrimaryMatch):
    case: ApprovedCase
