"""F11 v1, shared by case indexing and measured pre-rewrite plans."""
import json
from rewrite.tools.sql import tree
from rewrite.tools.privacy import safe_sql
from collections import Counter
from pglast import ast, parse_sql
from pglast.visitors import Visitor


def plan_signals(nodes):
    signals = set()
    relations = Counter()
    for node in nodes:
        if node.get("Actual Loops", 0) == 0:
            continue
        op = node["Node Type"]
        if "Relation Name" in node and op.endswith("Scan"):
            relations[node["Relation Name"]] += 1
        if op == "Sort":
            signals.add("disk_sort" if node.get("Sort Space Type") == "Disk" else "sort")
        if op == "WindowAgg":
            signals.add("window_aggregation")
        if op == "CTE Scan":
            signals.add("cte_scan")
        if op == "Aggregate" and any(child.get("Join Type") for child in node.get("Plans", [])):
            signals.add("join_before_aggregate")
        if op in {"Append", "Merge Append"}:
            signals.add("branch_append")
        if node.get("Join Type") in {"Semi", "Anti", "Left"}:
            signals.add(node["Join Type"].lower() + "_join")
        if node.get("Parent Relationship") == "SubPlan" and node["Actual Loops"] > 1:
            signals.add("repeated_subplan")
        if node.get("Temp Written Blocks", 0) > 0:
            signals.add("temp_write")
        if op.endswith("Scan") and node["Actual Loops"] >= 100:
            signals.add("high_scan_loops")
    if any(count > 1 for count in relations.values()):
        signals.add("repeated_relation_scan")
    return signals


class SQLSignals(Visitor):
    def __init__(self):
        self.tags = set()
        self.scalar_count = 0

    def visit_SelectStmt(self, ancestors, node):
        if node.distinctClause:
            self.tags.add("distinct_processing")
        if node.op.name == "SETOP_UNION" and not node.all:
            self.tags.add("union_deduplication")
        if node.havingClause:
            self.tags.add("having_filter")

    def visit_FuncCall(self, ancestors, node):
        if node.agg_distinct:
            self.tags.add("distinct_processing")

    def visit_SubLink(self, ancestors, node):
        if node.subLinkType.name == "EXPR_SUBLINK":
            self.scalar_count += 1

    def visit_RangeSubselect(self, ancestors, node):
        if node.subquery.groupClause:
            self.tags.add("grouped_subquery")
        if node.subquery.sortClause:
            self.tags.add("ordered_subquery")

    def visit_TypeCast(self, ancestors, node):
        if isinstance(node.arg, ast.TypeCast) and node.arg.typeName.names[-1].sval == "text" and node.typeName.names[-1].sval == "int4":
            self.tags.add("integer_text_roundtrip")

    def visit_A_Expr(self, ancestors, node):
        if node.name and node.name[-1].sval in ("=", ">", ">=", "<", "<=", "<>"):
            for arg in (node.lexpr, node.rexpr):
                if isinstance(arg, ast.FuncCall) and arg.funcname[-1].sval == "count":
                    self.tags.add("count_comparison")


def bottlenecks(sql, plans):
    # Only pre-rewrite observations enter this function. Require a majority of runs.
    support = Counter(tag for plan in plans for tag in plan_signals(plan))
    tags = {tag for tag, n in support.items() if n > len(plans) / 2}
    visitor = SQLSignals()
    visitor(parse_sql(sql))
    tags.update(visitor.tags)
    if visitor.scalar_count >= 2 and "repeated_relation_scan" in tags:
        tags.add("repeated_scalar_scan")
    if not tags:
        tags.add("unclassified")
    return sorted(tags), dict(sorted(support.items()))



AST_FIELDS = ("SelectStmt", "JoinExpr", "SubLink", "CommonTableExpr", "FuncCall", "distinctClause", "groupClause")


def ast_keys(value):
    if isinstance(value, dict):
        for key, child in value.items():
            yield key
            yield from ast_keys(child)
    elif isinstance(value, list):
        for child in value:
            yield from ast_keys(child)


def flatten(node):
    if not node.get("Node Type") or node.get("Actual Loops") is None:
        raise ValueError("incomplete measured plan")
    yield node
    for child in node.get("Plans", []):
        yield from flatten(child)


def payload(sql, plans, representative=0):
    """Single observation for live requests; majority signals for repeated case trials."""
    observations = [list(flatten(p["Plan"])) for p in plans]
    norm = safe_sql(sql)
    counts = Counter(ast_keys(tree(sql)))
    tags = set(bottlenecks(norm, observations)[0])
    for text, signal in ((" INTERSECT ", "intersection"), (" EXCEPT ", "set_difference"),
                         ("unnest(", "array_expansion"), ("row_number(", "window_ranking")):
        if text in norm:
            tags.add(signal)
    if len(tags) > 1:
        tags.discard("unclassified")
    nodes = [[n["Node Type"], len(n.get("Plans", [])), n.get("Join Type"), n.get("Relation Name")]
             for n in observations[representative]]
    return json.dumps(dict(bottlenecks=sorted(tags), ast={k: counts[k] for k in AST_FIELDS}, plan=nodes),
                      ensure_ascii=False)


def from_summary(sql, summary):
    from rewrite.input.handoff import Plan, postgres_plan
    if (not summary or summary.get("mode") != "measured" or summary.get("generic_plan") is not False
            or summary.get("status", "success") != "success" or summary.get("nodes_omitted")
            or summary.get("parameters") == "generic"):
        raise ValueError("complete measured plan unavailable")
    nodes = summary.get("nodes") or []
    if len(nodes) != summary.get("node_count", len(nodes)) or sum(n.get("parent") is None for n in nodes) != 1:
        raise ValueError("incomplete node tree")
    if any(n.get("role") and not n.get("parent_relationship") for n in nodes):
        raise ValueError("legacy plan missing parent relationship")
    if any((n.get("node") in {"Hash Join","Merge Join","Nested Loop"} and not n.get("join")) for n in nodes):
        raise ValueError("missing join type")
    plan = Plan.model_validate({**summary, "source":"handoff", "evidence_id":"shadow", "params_used":None})
    ids = {n.id for n in plan.nodes}
    if any(n.parent is not None and n.parent not in ids for n in plan.nodes):
        raise ValueError("missing parent")
    measured = postgres_plan(plan)
    compact = {node["id"]: node for node in nodes}
    for node in flatten(measured["Plan"]):
        source = compact[node["Handoff Node ID"]]
        for field, output in (("join","Join Type"), ("parent_relationship","Parent Relationship")):
            if source.get(field):
                node[output] = source[field]
    return payload(sql, [measured])
