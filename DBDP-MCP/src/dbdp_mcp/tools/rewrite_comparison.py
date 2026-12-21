"""Internal PostgreSQL result comparison for Rewrite evidence."""

from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal
from time import monotonic
from typing import Literal
from uuid import uuid4

import psycopg
from pglast import ast, parse_sql
from pglast.enums import A_Expr_Kind, NullTestType
from pglast.visitors import Visitor
from query_check.input.sql import inspect_input
from rewrite.tools.sql import request_hash

# Python adapters for these built-in scalar types preserve exact values. Arrays,
# floating-point values, intervals and other types need separate comparison rules.
_SCALAR_TYPES = {16, 17, 20, 21, 23, 25, 26, 1042, 1043, 1082, 1083, 1114, 1184, 1700}
_FUNCTIONS = {"abs", "avg", "coalesce", "count", "lower", "max", "min", "round", "sum", "upper"}
_AGGREGATES = {"avg", "count", "max", "min", "sum"}
_MAX_ROWS = 1000


@dataclass(frozen=True)
class Comparison:
    semantics: Literal["passed", "failed", "unknown"]
    reason: str
    comparison_snapshot: str | None = None
    original_rows: int | None = None
    candidate_rows: int | None = None
    observed_at: datetime | None = None


class _Unsupported(ValueError):
    pass


def _scalar_aggregate(stmt):
    """For a single aggregate projection, a positive constant LIMIT cannot pick among tied rows."""
    if (stmt.groupClause or stmt.havingClause or stmt.valuesLists or stmt.larg or stmt.rarg
            or len(stmt.targetList or ()) != 1 or stmt.limitOffset):
        return False
    value = stmt.targetList[0].val
    limit = stmt.limitCount
    return (isinstance(value, ast.FuncCall) and not value.over and value.funcname[-1].sval in _AGGREGATES
            and isinstance(limit, ast.A_Const) and isinstance(limit.val, ast.Integer) and limit.val.ival > 0)


def _column(node):
    if isinstance(node, ast.ColumnRef) and len(node.fields) == 1 and isinstance(node.fields[0], ast.String):
        return node.fields[0].sval
    return None


def _single_source(stmt):
    if (not isinstance(stmt, ast.SelectStmt) or stmt.larg or stmt.rarg or stmt.distinctClause
            or stmt.groupClause or stmt.havingClause or stmt.windowClause or stmt.limitCount
            or stmt.limitOffset or len(stmt.fromClause or ()) != 1):
        return None
    source = stmt.fromClause[0]
    return source if isinstance(source, ast.RangeVar) and not source.alias else None


def _tie_safe_rank(stmt):
    """Recognize one ranked CTE whose consumer cannot observe which peer won."""
    source = _single_source(stmt)
    if (not source or source.schemaname or not stmt.withClause or stmt.withClause.recursive
            or len(stmt.withClause.ctes) != 1 or len(stmt.targetList or ()) != 1):
        return None
    cte = stmt.withClause.ctes[0]
    inner = cte.ctequery
    if (cte.ctename != source.relname or cte.aliascolnames or not _single_source(inner)
            or inner.withClause):
        return None

    predicate = stmt.whereClause
    if (not isinstance(predicate, ast.A_Expr) or predicate.kind != A_Expr_Kind.AEXPR_OP
            or len(predicate.name or ()) != 1
            or predicate.name[0].sval != "=" or not isinstance(predicate.rexpr, ast.A_Const)
            or not isinstance(predicate.rexpr.val, ast.Integer) or predicate.rexpr.val.ival != 1):
        return None
    rank_name = _column(predicate.lexpr)
    rank = None
    projected = set()
    for target in inner.targetList or ():
        if rank_name and target.name == rank_name and rank is None:
            rank = target.val
        elif not target.name and _column(target.val):
            projected.add(_column(target.val))
        else:
            return None
    if (not isinstance(rank, ast.FuncCall) or len(rank.funcname) != 1
            or rank.funcname[0].sval != "row_number" or rank.args or not rank.over):
        return None
    window = rank.over
    if (window.name or window.refname or not window.partitionClause or not window.orderClause
            or not all(_column(key) for key in window.partitionClause)
            or not all(_column(key.node) and not key.useOp for key in window.orderClause)):
        return None

    aggregate = stmt.targetList[0].val
    if (not isinstance(aggregate, ast.FuncCall) or len(aggregate.funcname) != 1
            or aggregate.over or aggregate.agg_filter or aggregate.agg_order or aggregate.agg_distinct):
        return None
    if aggregate.funcname[0].sval == "count" and aggregate.agg_star:
        return rank
    if aggregate.funcname[0].sval == "sum" and len(aggregate.args or ()) == 1:
        # Every peer has the same first sort value, including a NULL peer group.
        column = _column(aggregate.args[0])
        if column in projected and column == _column(window.orderClause[0].node):
            return rank
    return None


def _ordered_limit(stmt):
    """An outer ordered LIMIT can be compared when neither result reaches the cutoff."""
    count = stmt.limitCount
    if (stmt.sortClause and not stmt.limitOffset and isinstance(count, ast.A_Const)
            and isinstance(count.val, ast.Integer) and 0 < count.val.ival <= _MAX_ROWS
            and not _scalar_aggregate(stmt)):
        return count.val.ival
    return None


class _ComparisonPolicy(Visitor):
    def __init__(self, statement):
        super().__init__()
        self.root = statement
        self.allowed_rank = _tie_safe_rank(statement)


    def visit_SelectStmt(self, ancestors, stmt):
        if stmt is self.root and _ordered_limit(stmt) is not None:
            return
        if (stmt.limitCount or stmt.limitOffset) and not _scalar_aggregate(stmt):
            raise _Unsupported("row selection with LIMIT or OFFSET is outside this comparison")

    def visit_RangeTableSample(self, ancestors, sample):
        raise _Unsupported("TABLESAMPLE is outside this comparison")

    def visit_FuncCall(self, ancestors, call):
        if call is self.allowed_rank:
            return
        # COUNT(DISTINCT key) misses the NULL partition. The rewrite adds
        # one when bool_or(key IS NULL) is true, including on nullable keys.
        if (len(call.funcname) == 1 and call.funcname[0].sval == "bool_or" and not call.over
                and len(call.args or ()) == 1 and isinstance(call.args[0], ast.NullTest)
                and call.args[0].nulltesttype == NullTestType.IS_NULL and _column(call.args[0].arg)):
            return
        if call.funcname[-1].sval not in _FUNCTIONS:
            raise _Unsupported("function is outside the deterministic comparison scope")

    def visit_SQLValueFunction(self, ancestors, value):
        raise _Unsupported("session-dependent value is outside this comparison")


def _check_query(sql, parameters):
    context = inspect_input(sql, parameters)
    if context["plan_parameters"] == "generic":
        raise _Unsupported("concrete parameters required")
    statement = parse_sql(context["sql"])[0].stmt
    _ComparisonPolicy(statement)(statement)
    return statement


def _read(conn, name, sql, parameters, max_rows):
    # Psycopg's raw cursor binds PostgreSQL $n placeholders without interpolating values.
    with psycopg.RawServerCursor(conn, name) as cursor:
        cursor.execute(sql, parameters)
        rows = cursor.fetchmany(max_rows + 1)
        if len(rows) > max_rows:
            raise _Unsupported("result exceeds row comparison limit")
        columns = tuple((col.name, col.type_code, cursor.pgresult.fmod(index))
                        for index, col in enumerate(cursor.description))
        if any(oid not in _SCALAR_TYPES for _, oid, _ in columns):
            raise _Unsupported("result column type is outside this comparison")
        if any(isinstance(value, Decimal) and not value.is_finite() for row in rows for value in row):
            raise _Unsupported("non-finite numeric result is outside this comparison")
        return columns, rows


def _compare_rows(original, candidate, *, ordered):
    if original == candidate:
        return "passed"
    if Counter(original) != Counter(candidate):
        return "failed"
    # The row sequence can vary within equal sort keys. This comparison
    # does not inspect sort key values, so it cannot decide that case.
    return "unknown" if ordered else "passed"


def compare_queries(dsn, original_sql, candidate_sql, parameters, *, max_rows=_MAX_ROWS, application_name=None):
    """Compare two checked SELECTs in one read-only transaction against a trusted target.

    This helper has no HTTP entry point. A caller must authorize the target and SQL pair.
    A result is scoped to the comparison snapshot and does not measure speed.
    """
    try:
        original = _check_query(original_sql, parameters)
        candidate = _check_query(candidate_sql, parameters)
    except _Unsupported as exc:
        return Comparison("unknown", str(exc))
    except ValueError:
        return Comparison("unknown", "SQL or parameter bindings are outside this comparison")

    ordered = bool(original.sortClause)
    if ordered and not candidate.sortClause:
        return Comparison("unknown", "candidate order is unspecified")
    if not 1 <= max_rows <= _MAX_ROWS:
        raise ValueError("max_rows must be within the comparison limit")
    bindings = tuple(parameters[str(i)] for i in range(1, len(parameters) + 1)) or None
    try:
        named = {"application_name": application_name} if application_name else {}
        with psycopg.connect(dsn, connect_timeout=5, options="-c default_transaction_read_only=on", **named) as conn:
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            conn.execute("SET LOCAL statement_timeout = '5s'")
            conn.execute("SET LOCAL lock_timeout = '1s'")
            conn.execute("SET LOCAL search_path = pg_catalog, public")
            snapshot, = conn.execute("SELECT pg_current_snapshot()::text").fetchone()
            limits = (_ordered_limit(original), _ordered_limit(candidate))
            # Slow original queries can exceed the usual 5s. Bound the pair as a whole
            # within the MCP client's 18s call timeout for this additional comparison.
            deadline = monotonic() + 12 if any(limits) else None
            results = []
            for name, sql, limit in zip(("rewrite_original", "rewrite_candidate"),
                                        (original_sql, candidate_sql), limits, strict=True):
                if deadline is not None:
                    remaining_ms = int((deadline - monotonic()) * 1000)
                    if remaining_ms <= 0:
                        raise _Unsupported("comparison timed out")
                    conn.execute(f"SET LOCAL statement_timeout = {remaining_ms}")
                columns, rows = _read(conn, name, sql, bindings, max_rows)
                if limit is not None and len(rows) >= limit:
                    raise _Unsupported("ordered LIMIT reached; boundary ties were not verified")
                results.append((columns, rows))
            (original_columns, original_rows), (candidate_columns, candidate_rows) = results
    except _Unsupported as exc:
        return Comparison("unknown", str(exc))
    except psycopg.errors.QueryCanceled:
        return Comparison("unknown", "comparison timed out")
    except (psycopg.Error, OverflowError):
        return Comparison("unknown", "comparison could not complete")

    semantics = (_compare_rows(original_rows, candidate_rows, ordered=ordered)
                 if original_columns == candidate_columns else "failed")
    reasons = {
        "passed": "columns and rows match",
        "failed": "columns or rows differ",
        "unknown": "row values match but result ordering could not be verified",
    }
    return Comparison(semantics, reasons[semantics], snapshot,
                      len(original_rows), len(candidate_rows), datetime.now(timezone.utc))


def collect_evidence(dsn, *, target_id, original_sql, candidate_sql, parameters,
                     case_id, snapshot_id, allowed_relations, application_name=None):
    """Return comparison status and the lookup record for the exact SQL pair.

    The target, request snapshot and relation scope come from the trusted caller.
    The comparison snapshot identifies the separate database transaction.
    """
    result = compare_queries(dsn, original_sql, candidate_sql, parameters, application_name=application_name)
    if result.semantics == "unknown":
        return result, None
    record = {
        "case_id": case_id,
        "allowed_relations": allowed_relations,
        "comparison_snapshot": result.comparison_snapshot,
        "verification": {
            "target_id": target_id,
            "request_hash": request_hash(target_id, original_sql, parameters),
            "candidate_hash": request_hash(target_id, candidate_sql, parameters),
            "snapshot_id": snapshot_id,
            "observed_at": result.observed_at.isoformat(),
            "evidence_id": "mcp-comparison-" + uuid4().hex,
            "semantics": result.semantics,
            "method": "result_comparison",
            "reason": result.reason,
            "performance": "not_run",
        },
    }
    return result, record
