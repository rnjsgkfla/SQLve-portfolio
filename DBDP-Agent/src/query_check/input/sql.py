"""The developer's input: one read-only SELECT, its intent, and the values of its $n parameters (if any)."""
from pglast import ast, parse_sql
from pglast.parser import ParseError
from pglast.stream import RawStream
from pglast.visitors import Visitor

from monitoring_agent.tools.sql_policy import lexical_problem, parser_problem

MAX_SQL_CHARS = 20000


class InvalidInput(ValueError):
    """The request cannot be checked (answered as 400 invalid_request)."""


class _Walk(Visitor):
    def __init__(self):
        super().__init__()
        self.params = set()
        self.writes = False

    def visit_ParamRef(self, ancestors, node):
        self.params.add(node.number)

    def visit(self, ancestors, node):
        if isinstance(node, (ast.InsertStmt, ast.UpdateStmt, ast.DeleteStmt, ast.MergeStmt)):
            self.writes = True
        return super().visit(ancestors, node)


def _relations(node, visible, found):
    """Real relations named in node, in order. visible: CTE names in scope at this point. A WITH list is visible in
    the statement's body; inside a CTE's own query only the CTEs before it are (all of them with RECURSIVE), so in
    WITH orders AS (SELECT * FROM orders) the inner orders is the real table."""
    if isinstance(node, (list, tuple)):
        for item in node:
            _relations(item, visible, found)
        return
    if not isinstance(node, ast.Node):
        return
    if isinstance(node, ast.RangeVar):
        if node.schemaname or node.relname not in visible:
            item = {"schema": node.schemaname, "name": node.relname}
            if item not in found:
                found.append(item)
        return
    with_clause = getattr(node, "withClause", None) if isinstance(node, _WITH_OWNERS) else None
    if with_clause:
        names = [c.ctename for c in with_clause.ctes]
        for index, cte in enumerate(with_clause.ctes):
            own = names if with_clause.recursive else names[:index]
            _relations(cte.ctequery, visible | set(own), found)
        visible = visible | set(names)
    for name in node:
        if name != "withClause" or not with_clause:
            _relations(getattr(node, name), visible, found)


_WITH_OWNERS = (ast.SelectStmt, ast.InsertStmt, ast.UpdateStmt, ast.DeleteStmt, ast.MergeStmt)


def tables_of(sql):
    """{"tables", "params", "writes"} of any statement (names that refer to a CTE in scope removed), or None when it
    does not parse. Also used for pg_stat_statements texts, which are normalized with $n and parse."""
    try:
        statements = parse_sql(sql)
    except ParseError:
        return None
    walker = _Walk()
    walker(statements)
    tables = []
    _relations(statements, frozenset(), tables)
    return {"tables": tables, "params": walker.params, "writes": walker.writes}


class _Substitute(Visitor):
    def __init__(self, values):
        super().__init__()
        self.values = values

    def visit_ParamRef(self, ancestors, node):
        value = self.values[str(node.number)]
        if value is None:
            return ast.A_Const(isnull=True)
        if isinstance(value, bool):
            return ast.A_Const(val=ast.Boolean(boolval=value))
        if isinstance(value, int):
            return ast.A_Const(val=ast.Integer(ival=value))
        if isinstance(value, float):
            return ast.A_Const(val=ast.Float(fval=repr(value)))
        return ast.A_Const(val=ast.String(sval=str(value)))


def bind(sql, parameters):
    """The statement with each $n replaced by its value as a SQL literal (quoted by the deparser).
    The literal is untyped, as with a client that sends text parameters; PostgreSQL infers its type."""
    tree = parse_sql(sql)
    _Substitute(parameters)(tree)
    return RawStream()(tree)


def _check_value(key, value):
    if value is None or isinstance(value, (bool, int, str)):
        return
    if isinstance(value, float) and value == value and value not in (float("inf"), float("-inf")):
        return
    raise InvalidInput(f"parameters.{key} must be a string, number, boolean or null")


def inspect_input(sql, parameters=None):
    """Query context of the developer's SQL; raises InvalidInput with a reason the developer can act on.

    The read-only policy of the monitoring agent applies (lexical guard, PostgreSQL 18 parser, function allowlist):
    even a plain EXPLAIN can evaluate immutable functions while planning.
    parameters: {"1": value, ...} for $1...; either empty (a generic plan only) or one value per parameter.
    """
    if not isinstance(sql, str) or not sql.strip():
        raise InvalidInput("sql must be a non-empty SQL statement")
    if len(sql) > MAX_SQL_CHARS:
        raise InvalidInput(f"sql is longer than {MAX_SQL_CHARS} characters")
    sql = sql.strip().rstrip(";").strip()
    problem = lexical_problem(sql) or parser_problem(sql, allow_explain_analyze=False)
    if problem:
        raise InvalidInput(f"query check accepts one read-only SELECT statement: {problem}")
    if not isinstance(parse_sql(sql)[0].stmt, ast.SelectStmt):
        raise InvalidInput("query check accepts one SELECT (or WITH ... SELECT) statement; DML and DDL are out of scope")
    parsed = tables_of(sql)
    if not parsed["tables"]:
        raise InvalidInput("the statement reads no table")

    parameters = dict(parameters or {})
    expected = {str(n) for n in parsed["params"]}
    gaps = [f"${n}" for n in range(1, max(parsed["params"], default=0) + 1) if n not in parsed["params"]]
    if gaps:
        # PostgreSQL cannot type a missing parameter, and the rewrite agent requires keys "1".."max" without gaps.
        raise InvalidInput(f"$n parameters must be numbered from $1 without gaps; missing {', '.join(gaps)}")
    if parameters:
        missing, extra = sorted(expected - set(parameters)), sorted(set(parameters) - expected)
        if missing or extra:
            raise InvalidInput("parameters must give one value per $n in the SQL"
                               + (f"; missing {', '.join('$' + k for k in missing)}" if missing else "")
                               + (f"; not in the SQL: {', '.join(extra)}" if extra else ""))
        for key, value in parameters.items():
            _check_value(key, value)
    bound = bind(sql, parameters) if parameters else None
    if bound:
        problem = lexical_problem(bound) or parser_problem(bound, allow_explain_analyze=False)
        if problem:
            raise InvalidInput(f"the SQL with its parameter values is not allowed: {problem}")
    return {
        "sql": sql,
        "parameters": parameters,
        "tables": parsed["tables"],
        "parameterized": bool(expected),
        # The statement plans are made of: literal values when given, otherwise the $n form (generic plan).
        "plan_sql": bound or sql,
        "plan_parameters": "bound" if bound else ("generic" if expected else "none"),
    }
