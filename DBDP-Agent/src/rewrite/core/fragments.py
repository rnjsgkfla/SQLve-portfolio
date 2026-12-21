"""Opt-in Level 3 transformations on a closed subset of PostgreSQL SELECT trees."""
from pglast import ast, parse_sql, enums
from pglast.stream import RawStream

from rewrite.core.reuse import pattern_relations, require, slots
from rewrite.tools.sql import fingerprint, validate_select


def walk(node):
    if isinstance(node, tuple):
        for child in node:
            yield from walk(child)
    elif isinstance(node, ast.Node):
        yield node
        for key in node:
            yield from walk(getattr(node, key))


def terms(node):
    if isinstance(node, ast.BoolExpr) and node.boolop == enums.BoolExprType.AND_EXPR:
        return list(node.args)
    return [node]


def simple_op(node, ops):
    return (isinstance(node, ast.A_Expr) and node.kind == enums.A_Expr_Kind.AEXPR_OP
            and len(node.name or ()) == 1 and node.name[0].sval in ops)


def rewrite(sql, params, pattern, relations, schema=None):
    validate_select(sql)
    require(pattern_relations(pattern, relations))
    require(all(type(v) is int and pattern.values.minimum <= v <= pattern.values.maximum
                for _, v in slots(sql, params)))
    stmt = parse_sql(sql)[0].stmt
    # Reject ambiguous aliases, hidden sources, and deparsing changes before editing.
    require(fingerprint(RawStream()(stmt)) == fingerprint(sql))
    nodes = list(walk(stmt))
    selects = [n for n in nodes if isinstance(n, ast.SelectStmt)]
    require(len(selects) <= 2)
    for s in selects:
        require(not any((s.withClause, s.intoClause, s.limitCount, s.limitOffset, s.lockingClause,
                         s.windowClause, s.distinctClause, s.sortClause, s.havingClause, s.op, s.valuesLists)))
    for n in nodes:
        require(not isinstance(n, (ast.RangeSubselect, ast.RangeFunction, ast.RangeTableSample,
                                   ast.SQLValueFunction, ast.GroupingSet)))
        if isinstance(n, ast.JoinExpr):
            require(not n.alias and not n.usingClause and not n.isNatural)
        if isinstance(n, ast.FuncCall):
            require(len(n.funcname) == 1 and n.funcname[0].sval in {'count','sum','min','max','avg'}
                    and not any((n.over, n.agg_order, n.agg_within_group, n.func_variadic)))
    aliases = {}
    for r in (n for n in nodes if isinstance(n, ast.RangeVar)):
        require(not r.catalogname and not (r.alias and r.alias.colnames))
        keys = [t.key() for t in relations if t.table == r.relname and r.schemaname in (None, t.schema_name)]
        require(len(keys) == 1)
        alias = r.alias.aliasname if r.alias else r.relname
        require(alias not in aliases)
        aliases[alias] = keys[0]
    require(set(aliases.values()) == {r.key() for r in relations})
    require(len(aliases) == len(set(aliases.values())))

    def column(ref, target=True):
        require(isinstance(ref, ast.ColumnRef) and len(ref.fields) in (1, 2)
                and all(isinstance(f, ast.String) for f in ref.fields))
        require(len(ref.fields) == 2 or len(aliases) == 1)
        alias = ref.fields[0].sval if len(ref.fields) == 2 else next(iter(aliases))
        require(alias in aliases)
        key, name = aliases[alias], ref.fields[-1].sval
        if target:
            require(any(t.key() == key and t.column == name for t in pattern.targets))
        if schema is not None:
            types = [c.data_type.lower() for t in schema.tables if t.key() == key
                     for c in t.columns if c.name == name]
            require(len(types) == 1 and types[0] in (('integer','int4') if target else
                    ('integer','int4','numeric','decimal','bigint','int8','smallint','int2')))
        return alias

    links = [n for n in nodes if isinstance(n, ast.SubLink)]
    casts = [n for n in nodes if isinstance(n, ast.TypeCast)]
    if pattern.rule == 'COUNT_TO_EXISTS':
        require(not casts and len(links) == 1 and len(selects) == 2)
        link = links[0]
        inner = link.subselect
        require(link.subLinkType == enums.SubLinkType.EXPR_SUBLINK and not inner.groupClause
                and len(inner.targetList or ()) == 1 and len(inner.fromClause or ()) == 1
                and isinstance(inner.fromClause[0], ast.RangeVar))
        require(inner.targetList[0].val == parse_sql('SELECT count(*)')[0].stmt.targetList[0].val)
        r = inner.fromClause[0]
        local = r.alias.aliasname if r.alias else r.relname
        correlations = 0
        for term in terms(inner.whereClause):
            require(simple_op(term, ('=', '<>', '>', '<', '>=', '<=')))
            if isinstance(term.rexpr, ast.ColumnRef):
                require(term.name[0].sval == '=' and column(term.lexpr) == local and column(term.rexpr) != local)
                correlations += 1
            else:
                require(column(term.lexpr, False) == local and isinstance(term.rexpr, (ast.A_Const, ast.ParamRef)))
        require(correlations == 1)
        predicates = terms(stmt.whereClause)
        matches = [i for i,n in enumerate(predicates) if simple_op(n, ('>', '=')) and n.lexpr is link]
        require(len(matches) == 1)
        i = matches[0]
        pred = predicates[i]
        require(isinstance(pred.rexpr, ast.A_Const) and isinstance(pred.rexpr.val, ast.Integer)
                and pred.rexpr.val.ival == 0)
        link.subLinkType = enums.SubLinkType.EXISTS_SUBLINK
        inner.targetList = parse_sql('SELECT 1')[0].stmt.targetList
        predicates[i] = (link if pred.name[0].sval == '>' else
                         ast.BoolExpr(boolop=enums.BoolExprType.NOT_EXPR, args=(link,)))
        if len(predicates) == 1:
            stmt.whereClause = predicates[0]
        else:
            stmt.whereClause.args = tuple(predicates)
    elif pattern.rule == 'EXTREMA_DISTINCT':
        require(not casts and len(links) <= 1)
        funcs = [n for n in nodes if isinstance(n, ast.FuncCall) and n.agg_distinct]
        require(1 <= len(funcs) <= 2)
        for fn in funcs:
            require(fn.funcname[0].sval in ('min','max') and not fn.agg_filter and len(fn.args or ()) == 1)
            require(any(t.val is fn for s in selects for t in s.targetList or ()))
            column(fn.args[0])
            fn.agg_distinct = False
    elif pattern.rule == 'INT_TEXT_FILTER':
        require(not links and len(casts) == 2)
        filters = [stmt.whereClause] + [n.agg_filter for n in nodes if isinstance(n, ast.FuncCall)]
        matches = [n for f in filters for n in terms(f) if isinstance(n, ast.A_Expr)
                   and isinstance(n.lexpr, ast.TypeCast)]
        require(len(matches) == 1)
        pred = matches[0]
        require(simple_op(pred, ('=', '<>', '>', '<', '>=', '<=')) or pred.kind == enums.A_Expr_Kind.AEXPR_BETWEEN)
        values = pred.rexpr if isinstance(pred.rexpr, tuple) else (pred.rexpr,)
        require(all(isinstance(v, (ast.A_Const, ast.ParamRef)) for v in values))
        cast = pred.lexpr
        require(isinstance(cast.arg, ast.TypeCast))
        expected = parse_sql('SELECT x::text::integer')[0].stmt.targetList[0].val
        require(cast.typeName == expected.typeName and cast.arg.typeName == expected.arg.typeName)
        column(cast.arg.arg)
        pred.lexpr = cast.arg.arg
    else:
        raise ValueError('unsupported fragment')
    candidate = RawStream()(stmt)
    require(parse_sql(candidate)[0].stmt == stmt)
    return candidate
