"""Parse identities are retrieval guards, never semantic equivalence proofs."""
import hashlib
import json

from pglast import ast, parse_sql
from pglast.parser import parse_sql_json

from monitoring_agent.tools.sql_policy import parser_problem


class RewriteInputError(ValueError):
    """A rejected user SQL/binding, distinct from programming/dependency failures."""


def tree(sql):
    try:
        parsed = json.loads(parse_sql_json(sql))
    except Exception as exc:
        raise ValueError("invalid PostgreSQL SQL") from exc
    return parsed


def fingerprint(sql, *, template=False, preserve_repeats=True, preserve_list_offsets=False):
    slots = {}
    occurrence = 0
    ignored_fields = {"location", "stmt_location", "stmt_len", "version"}
    if not preserve_list_offsets:
        ignored_fields.update({"rexpr_list_start", "rexpr_list_end"})

    def clean(value):
        nonlocal occurrence
        if isinstance(value, list):
            return [clean(v) for v in value]
        if not isinstance(value, dict):
            return value
        if template and ("A_Const" in value or "ParamRef" in value):
            if "A_Const" in value:
                literal = {k: v for k, v in value["A_Const"].items() if k != "location"}
                if literal.get("isnull"):
                    return {"NullLiteral": True}
                key = ("literal", json.dumps(literal, sort_keys=True))
            else:
                key = ("parameter", value["ParamRef"]["number"])
            if not preserve_repeats:
                occurrence += 1
                return {"ValueSlot": occurrence}
            # Preserve equality/repeated-position relationships, not actual values.
            slots.setdefault(key, len(slots) + 1)
            return {"ValueSlot": slots[key]}
        return {k: clean(v) for k, v in value.items() if k not in ignored_fields}
    return json.dumps(clean(tree(sql)), sort_keys=True, ensure_ascii=False)


def validate_select(sql):
    problem = parser_problem(sql, allow_explain_analyze=False)
    if problem:
        raise RewriteInputError(problem)
    if not isinstance(parse_sql(sql)[0].stmt, ast.SelectStmt):
        raise RewriteInputError("rewrite supports a single SELECT only")


def validate_parameters(sql, parameters):
    """Positional bindings use JSON keys '1', '2', ...; never interpolate values."""
    positions = set()

    def walk(value):
        if isinstance(value, dict):
            if "ParamRef" in value:
                positions.add(value["ParamRef"]["number"])
            for item in value.values():
                walk(item)
        elif isinstance(value, list):
            for item in value:
                walk(item)
    walk(tree(sql))
    if positions != set(range(1, max(positions, default=0) + 1)):
        raise RewriteInputError("parameter positions must be consecutive starting at $1")
    if set(parameters) != {str(i) for i in range(1, max(positions, default=0) + 1)}:
        raise RewriteInputError("parameters must contain all positional bindings using keys '1', '2', ...")


def validate_candidate_scope(original, candidate, approved_sql, relations):
    """Reject known scope violations even when the verifier is unavailable."""
    def features(sql):
        ctes, sources, functions = set(), set(), set()

        def walk(value):
            if isinstance(value, dict):
                if "CommonTableExpr" in value:
                    ctes.add(value["CommonTableExpr"]["ctename"])
                if "RangeVar" in value:
                    item = value["RangeVar"]
                    sources.add((item.get("schemaname"), item["relname"]))
                if "FuncCall" in value:
                    parts = value["FuncCall"].get("funcname", [])
                    name = tuple(part["String"]["sval"] for part in parts)
                    functions.add(name[1:] if name[:1] == ("pg_catalog",) else name)
                for child in value.values():
                    walk(child)
            elif isinstance(value, list):
                for child in value:
                    walk(child)
        walk(tree(sql))
        return {r for r in sources if not (r[0] is None and r[1] in ctes)}, functions

    original_relations, original_functions = features(original)
    candidate_relations, candidate_functions = features(candidate)
    _, approved_functions = features(approved_sql)
    resolved = {r.key() for r in relations}
    for schema, name in candidate_relations:
        if (schema, name) in original_relations:
            continue
        if (None, name) in original_relations and (schema, name) in resolved:
            continue
        if schema is None and any(n == name for _, n in original_relations):
            continue
        raise RewriteInputError("candidate adds an unapproved relation")
    if not candidate_functions.issubset(original_functions | approved_functions):
        raise RewriteInputError("candidate adds an unapproved function")


def parameter_count(sql):
    positions = []

    def walk(value):
        if isinstance(value, dict):
            if "ParamRef" in value:
                positions.append(value["ParamRef"]["number"])
            for child in value.values():
                walk(child)
        elif isinstance(value, list):
            for child in value:
                walk(child)
    walk(tree(sql))
    return max(positions, default=0)


def keywords(sql):
    names = set()

    def walk(value):
        if isinstance(value, dict):
            if "RangeVar" in value:
                node = value["RangeVar"]
                names.add((node.get("schemaname") or "") + "." + node["relname"])
            for item in value.values():
                walk(item)
        elif isinstance(value, list):
            for item in value:
                walk(item)
    walk(tree(sql))
    return sorted(names)


def request_hash(target_id, sql, parameters):
    # Preserve the request identity exchanged with already deployed MCP verifiers.
    payload = json.dumps([target_id, fingerprint(sql, preserve_list_offsets=True), parameters], sort_keys=True,
                         ensure_ascii=False, allow_nan=False)
    return hashlib.sha256(payload.encode()).hexdigest()
