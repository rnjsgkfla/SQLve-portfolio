"""DBA opt-in pattern contracts. A vector score never grants reuse rights."""
import json
from pglast import ast, parse_sql
from pglast.stream import RawStream
from pglast.visitors import Visitor

from rewrite.core import aggregate_patterns, sales_patterns
from rewrite.tools.sql import fingerprint, tree, validate_parameters, validate_select

LEVEL = {"exact_sql": 1, "same_template": 2, "rewrite_pattern": 3}
GENERIC = {"inefficient_sql", "other", "unknown", "unclassified", ""}
TYPES = {"int2": "smallint", "int4": "integer", "int8": "bigint"}


def typed(value):
    return json.dumps(value, sort_keys=True, allow_nan=False)


def slots(sql, params):
    validate_parameters(sql, params)
    found = []

    def walk(node):
        if isinstance(node, list):
            for child in node:
                walk(child)
        elif isinstance(node, dict):
            if "A_Const" in node:
                value = node["A_Const"].copy()
                pos = value.pop("location")
                found.append((pos, "literal", value["ival"].get("ival", 0) if "ival" in value else value))
            elif "ParamRef" in node:
                ref = node["ParamRef"]
                key = str(ref["number"])
                found.append((ref["location"], key, params[key]))
            else:
                for child in node.values():
                    walk(child)

    walk(tree(sql))
    return [(kind, value) for _, kind, value in sorted(found)]


def template_allowed(case, current):
    before = slots(case.original_sql, case.original_parameters)
    after = slots(current.sql, current.parameters)
    if len(before) != len(after):
        return False
    for index, ((kind, old), (other, new)) in enumerate(zip(before, after), 1):
        if kind != other:
            return False
        if typed(old) == typed(new):
            continue
        bounds = case.template_slots.get(str(index))
        if not bounds or type(old) is not int or type(new) is not int:
            return False
        if not all(bounds.minimum <= v <= bounds.maximum for v in (old, new)):
            return False
    return True


def candidate_allowed(case, current, inspection, schema, sql):
    if case.scope == "rewrite_pattern":
        return fingerprint(sql) == fingerprint(approved_transform(case, current, inspection, schema))
    if case.scope == "exact_sql":
        return fingerprint(sql) == fingerprint(case.tuned_sql)
    if fingerprint(sql, template=True) != fingerprint(case.tuned_sql, template=True):
        return False
    # A DBA-approved template cannot authorize a different rewrite or invented values.
    old = slots(case.original_sql, case.original_parameters)
    now = slots(current.sql, current.parameters)
    mapping = {typed(a): typed(b) for a, b in zip(old, now)}
    reference = slots(case.tuned_sql, case.original_parameters)
    proposed = slots(sql, current.parameters)
    return len(reference) == len(proposed) and all(
        mapping.get(typed(a), typed(a)) == typed(b) for a, b in zip(reference, proposed))


def require(ok):
    if not ok:
        raise ValueError("SQL outside approved rewrite pattern")


def aggregate_transform(stmt, sql, params, pattern, relation):
    """Match a complete approved statement. Do not copy any unvalidated SQL into the output."""
    projection = ", ".join(RawStream()(t) for t in stmt.targetList or ())
    require(projection in aggregate_patterns.PROJECTIONS)
    occurrences = slots(sql, params)
    require(occurrences and all(x == occurrences[0] for x in occurrences))
    kind, value = occurrences[0]
    require(type(value) is int and 0 <= value <= 2147483647
            and pattern.values.minimum <= value <= pattern.values.maximum)
    token = str(value) if kind == "literal" else "$" + kind
    names = set()
    tables = set()

    class Resolve(Visitor):
        def visit_ColumnRef(self, ancestors, node):
            if isinstance(node.fields[-1], ast.String):
                names.add(node.fields[-1].sval)

        def visit_RangeVar(self, ancestors, node):
            if node.relname == relation.table and node.schemaname in (None, relation.schema_name):
                tables.add(node.schemaname)

    Resolve()(stmt)
    require(len(tables) == 1)
    schema_name = tables.pop()

    def quote(name):
        return '"' + name.replace('"', '""') + '"'

    table = (quote(schema_name) + "." if schema_name else "") + quote(relation.table)
    actual = fingerprint(sql)
    for target in pattern.targets:
        if target.key() != relation.key() or target.column not in names:
            continue
        original, tuned = aggregate_patterns.pair(pattern.rule, table, quote(target.column), token, projection)
        if actual == fingerprint(original):
            return tuned, target
    raise ValueError("unapproved aggregate expression or target")


def transform(sql, params, pattern, relation):
    """Match the whole statement, including the absence of extra clauses."""
    validate_select(sql)
    validate_parameters(sql, params)
    stmt = parse_sql(sql)[0].stmt
    if pattern.rule in sales_patterns.RULES:
        target = pattern.targets[0]
        require(target.key() == relation.key())
        values = slots(sql, params)
        require(values and all(v == values[0] for v in values) and values[0][0] == "literal")
        cutoff = values[0][1]
        require(type(cutoff) is int and pattern.values.minimum <= cutoff <= pattern.values.maximum)
        original, tuned = sales_patterns.pair(pattern.rule, cutoff)
        require(fingerprint(original) == fingerprint(sql))
        return tuned, target
    if pattern.rule in aggregate_patterns.RULES:
        return aggregate_transform(stmt, sql, params, pattern, relation)
    require(len(stmt.fromClause or ()) == len(stmt.targetList or ()) == 1)
    source, target = stmt.fromClause[0], stmt.targetList[0]
    require(isinstance(source, ast.RangeVar) and source.relname == relation.table
            and source.schemaname in (None, relation.schema_name) and not source.alias)
    table = RawStream()(source)
    alias = ""
    if target.name:
        alias = ' AS "' + target.name.replace('"', '""') + '"'

    def column(node):
        require(isinstance(node, ast.ColumnRef) and len(node.fields) == 1
                and isinstance(node.fields[0], ast.String))
        return node.fields[0].sval

    def predicate(node):
        require(isinstance(node, ast.A_Expr) and len(node.name or ()) == 1)
        op = node.name[0].sval
        require(op in ("=", "<>", ">", "<", "<=", ">="))
        right = node.rexpr
        if isinstance(right, ast.ParamRef):
            value = params[str(right.number)]
        else:
            require(isinstance(right, ast.A_Const) and isinstance(right.val, ast.Integer))
            value = right.val.ival
        require(type(value) is int and pattern.values.minimum <= value <= pattern.values.maximum)
        return column(node.lexpr), RawStream()(node.lexpr), op, RawStream()(right)

    if pattern.rule == "OR_TO_IN":
        where = stmt.whereClause
        require(isinstance(where, ast.BoolExpr) and 2 <= len(where.args) <= 64)
        parts = [predicate(v) for v in where.args]
        key, col = parts[0][:2]
        require(all(k == key and op == "=" for k, _, op, _ in parts))
        require(column(target.val) == key)
        start = f"SELECT {col}{alias} FROM {table} WHERE "
        original = start + " OR ".join(f"{col} = {v}" for _, _, _, v in parts)
        candidate = start + col + " IN (" + ", ".join(p[3] for p in parts) + ")"
    else:
        key, col, op, value = predicate(stmt.whereClause)
        tail = f"FROM {table} WHERE {col} {op} {value}"
        if pattern.rule == "COUNT_TO_EXISTS":
            require(target.name)
            original = f"SELECT count(*) > 0{alias} {tail}"
            candidate = f"SELECT EXISTS (SELECT 1 {tail}){alias}"
        else:
            fn = target.val
            require(pattern.rule == "EXTREMA_DISTINCT" and isinstance(fn, ast.FuncCall)
                    and len(fn.funcname) == 1 and fn.funcname[0].sval in ("min", "max"))
            name = fn.funcname[0].sval
            original = f"SELECT {name}(DISTINCT {col}){alias} {tail}"
            candidate = f"SELECT {name}({col}){alias} {tail}"
    require(fingerprint(sql) == fingerprint(original))
    allowed = [t for t in pattern.targets if t.key() == relation.key() and t.column == key]
    require(len(allowed) == 1)
    return candidate, allowed[0]


def pattern_relations(pattern, relations):
    if not pattern or not relations:
        return False
    if pattern.fragment_relations:
        return {r.key() for r in relations} <= {r.key() for r in pattern.fragment_relations}
    return len(relations) == 1 and any(t.key() == relations[0].key() for t in pattern.targets)


def validate_source(case):
    if case.pattern and case.pattern.fragment_relations:
        from rewrite.core.fragments import rewrite
        sql = rewrite(case.original_sql, case.original_parameters, case.pattern, case.relations)
        require(fingerprint(sql) == fingerprint(case.tuned_sql))
        return
    require(len(case.relations) == 1 and case.pattern is not None)
    sql, _ = transform(case.original_sql, case.original_parameters, case.pattern, case.relations[0])
    require(fingerprint(sql) == fingerprint(case.tuned_sql))


def approved_transform(case, current, inspection, schema):
    validate_source(case)
    if case.pattern.fragment_relations:
        from rewrite.core.fragments import rewrite
        require(case.pattern.cause in inspection.bottlenecks)
        require(schema is not None and schema.schema_revision == inspection.schema_revision == case.schema_revision)
        return rewrite(current.sql, current.parameters, case.pattern, inspection.relations, schema)
    require(len(inspection.relations) == 1 and case.pattern.cause in inspection.bottlenecks)
    sql, target = transform(current.sql, current.parameters, case.pattern, inspection.relations[0])
    columns = [c for t in schema.tables if t.key() == target.key()
               for c in t.columns if c.name == target.column]
    require(len(columns) == 1)
    actual = columns[0].data_type.lower()
    require(TYPES.get(actual, actual) == TYPES.get(target.data_type, target.data_type))
    return sql
