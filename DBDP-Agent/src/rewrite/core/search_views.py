"""SQL views used by the F11 producers and retriever."""
from pglast import ast, enums, parse_sql
from pglast.stream import RawStream

from rewrite.core.fragments import walk


def fragment_sql(sql):
    stmt = parse_sql(sql)[0].stmt
    if not isinstance(stmt, ast.SelectStmt):
        return {}
    where = stmt.whereClause
    if not (isinstance(where, ast.BoolExpr) and where.boolop == enums.BoolExprType.AND_EXPR
            and stmt.fromClause and not any((stmt.withClause, stmt.op, stmt.intoClause))):
        return {}
    linked = [n for n in where.args if any(isinstance(x, ast.SubLink) for x in walk(n))]
    kept = [n for n in where.args if n not in linked] if linked else [
        n for n in where.args if isinstance(n, ast.A_Expr) and n.kind == enums.A_Expr_Kind.AEXPR_BETWEEN]
    if len(linked) > 1 or not kept or len(kept) == len(where.args):
        return {}
    predicate = 'SELECT 1 FROM '+', '.join(RawStream()(r) for r in stmt.fromClause)+' WHERE '+RawStream()(where)
    stmt.whereClause = kept[0] if len(kept)==1 else ast.BoolExpr(boolop=where.boolop,args=tuple(kept))
    return {'outer': RawStream()(stmt), 'predicate': predicate}
