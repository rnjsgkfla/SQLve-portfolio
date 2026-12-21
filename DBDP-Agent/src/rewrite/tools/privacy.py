"""Allowlisted OpenAI payloads. Raw reports and data values remain local.

Literal substitution/restoration uses PostgreSQL ASTs, never string replacement.
This is not a complete anonymizer of identifiers: schema/table/column names are
intentionally retained. Credentials are additionally redacted on the final payload.
"""
import copy
import json
import math
import re

from pglast import ast, parse_sql
from pglast.stream import RawStream
from pglast.visitors import Visitor

from monitoring_agent.tools.redact import redact
from rewrite.tools.sql import parameter_count


def interval_qualifier(ancestors):
    """INTERVAL DAY and similar qualifiers are parser flags, not data literals."""
    if not isinstance(ancestors.node, tuple):
        return False
    parent = ancestors[1]
    return (isinstance(parent, ast.TypeName)
            and tuple(part.sval for part in parent.names or ()) == ("pg_catalog", "interval")
            and ancestors.node is parent.typmods)


def structural_constant(node):
    """Integer 0 and 1 (rn = 1, LIMIT 1, OFFSET 0, flag = 0) carry query shape, not data.

    Masking them hides whether a request matches an approved case (rankmax rn = 1), so
    the model hedges with a guard branch. Only used for proposal payloads; search keeps
    the fully masked SQL the case embeddings were built from.
    """
    return isinstance(node.val, ast.Integer) and node.val.ival in (0, 1)


def parameterize(sql, keep_structural=False):
    """Return safe SQL plus a local-only map of synthetic positions to literals."""
    statements = parse_sql(sql)
    start = parameter_count(sql)
    bindings = {}

    class Mask(Visitor):
        def visit_A_Const(self, ancestors, node):
            if interval_qualifier(ancestors) or (keep_structural and structural_constant(node)):
                return None
            position = start + len(bindings) + 1
            bindings[position] = copy.deepcopy(node)
            return ast.ParamRef(number=position)

    Mask()(statements)
    return RawStream()(statements), bindings


def restore(sql, bindings):
    statements = parse_sql(sql)

    class Restore(Visitor):
        def visit_ParamRef(self, ancestors, node):
            if node.number in bindings:
                return copy.deepcopy(bindings[node.number])

    Restore()(statements)
    return RawStream()(statements)


def safe_label(value):
    return value if isinstance(value, str) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_.:-]{0,100}", value) else None


def safe_sql(value):
    return parameterize(value)[0]


class ReferenceSlots:
    """One disjoint, reference-only namespace for case and schema SQL fragments.

    Existing case parameters are remapped too. Shared literal identities stay
    recognizable across original/tuned examples without exposing their values.
    None of these positions participates in request literal restoration.
    """

    def __init__(self, start_after, keep_structural=False):
        self.start_after = start_after
        self.keep_structural = keep_structural
        self.slots = {}

    @property
    def positions(self):
        return sorted(self.slots.values())

    def mask(self, sql):
        statements = parse_sql(sql)
        allocator = self

        class Mask(Visitor):
            def slot(self, key):
                allocator.slots.setdefault(key, allocator.start_after + len(allocator.slots) + 1)
                return ast.ParamRef(number=allocator.slots[key])

            def visit_ParamRef(self, ancestors, node):
                return self.slot(("parameter", node.number))

            def visit_A_Const(self, ancestors, node):
                if interval_qualifier(ancestors) or (allocator.keep_structural and structural_constant(node)):
                    return None
                return self.slot(("literal", RawStream()(node)))

        Mask()(statements)
        return RawStream()(statements)


def parameter_positions(sql):
    found = set()

    class Positions(Visitor):
        def visit_ParamRef(self, ancestors, node):
            found.add(node.number)

    Positions()(parse_sql(sql))
    return found


def search_payload(text):
    source = json.loads(text)
    query = source.get("query") or {}
    sql = source.get("sql") or query.get("query_text")
    if not isinstance(sql, str):
        raise ValueError("search needs SQL")
    # Intent/reason/evidence are free text and may repeat parameter/credential data.
    # Do not transmit them; structural SQL and categorical issue codes are sufficient.
    labels = source.get("bottlenecks", []) + ([source["issue"]] if source.get("issue") else [])
    return redact({"sql": safe_sql(sql), "bottlenecks": [v for x in labels if (v := safe_label(x))]})[0]


def proposal_payload(context):
    current = context["request"]["reports"][0]
    sql, bindings = parameterize(current["sql"], keep_structural=True)
    allowed_positions = parameter_positions(sql)
    references = ReferenceSlots(max(allowed_positions, default=0), keep_structural=True)
    schema = context["schema"]
    case = context["approved_case"]
    inspection = context["inspection"]
    tables = []
    for table in schema["tables"]:
        tables.append({"schema_name": table["schema_name"], "table": table["table"],
            "columns": table["columns"], "unique_keys": table.get("unique_keys"),
            "indexes": [references.mask(value) for value in table.get("indexes", [])]})
    requirements = []
    for requirement in case.get("requirements", []):
        item = {key: requirement[key] for key in ("kind", "relation", "columns") if key in requirement}
        if requirement.get("index_definition"):
            item["index_definition"] = references.mask(requirement["index_definition"])
        requirements.append(item)
    outline = []

    def walk(node):
        if not isinstance(node, dict):
            return
        entry = {key: node[key] for key in ("Node Type", "Relation Name", "Plan Rows", "Actual Rows",
                 "Actual Loops", "Total Cost", "Shared Read Blocks", "Temp Written Blocks") if key in node}
        if entry:
            outline.append(entry)
        for child in node.get("Plans", []):
            walk(child)
    plan = inspection.get("measured_plan") or inspection.get("estimated_plan") or {}
    walk(plan.get("Plan", plan))
    metrics = {k: v for k, v in inspection.get("metrics", {}).items()
               if safe_label(k) and type(v) in (int, float) and math.isfinite(v)}
    payload = {"request": {"sql": sql, "parameter_positions": list(current["parameters"]),
                "synthetic_literal_positions": list(bindings), "values_sent": False,
                "allowed_placeholder_positions": sorted(allowed_positions)},
        "schema": {"tables": tables},
        "inspection": {"plan_outline": outline, "metrics": metrics,
                       "bottlenecks": [v for x in inspection.get("bottlenecks", []) if (v := safe_label(x))]},
        "approved_case": {"case_id": safe_label(case["case_id"]) or "selected_case", "strategy": safe_label(case["strategy"]),
            "original_sql": references.mask(case["original_sql"]), "tuned_sql": references.mask(case["tuned_sql"]),
            "requirements": requirements}}
    # Never send exception text, previous model output or verification evidence on correction.
    reason = context.get("retry_reason")
    if reason in ("duplicate", "other_template", "outside_scope", "invalid_candidate", "generation_failed"):
        payload["retry_reason"] = reason
    payload["reference_placeholder_positions"] = references.positions
    return redact(payload)[0], bindings
