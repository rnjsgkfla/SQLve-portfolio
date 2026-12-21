"""Closed, single-key PostgreSQL patterns. Never substitute arbitrary SQL fragments."""
from typing import Literal, get_args

AggregateRule = Literal[
    "DROP_INNER_SORT", "INLINE_SINGLE_CTE", "FOLD_SELF_UNION", "INTERSECT_SUBSET",
    "EXCEPT_COMPLEMENT", "SELF_SEMIJOIN", "SELF_ANTIJOIN", "UNIQUE_SELF_JOIN",
    "INT_TEXT_FILTER", "WINDOW_KEY_GROUP", "DISJOINT_RANGES", "COLLAPSE_GROUPS",
]
RULES = get_args(AggregateRule)
CAUSES = {
    "DROP_INNER_SORT": "unused_aggregate_sort",
    "INLINE_SINGLE_CTE": "single_use_materialization",
    "FOLD_SELF_UNION": "duplicate_union_scan",
    "INTERSECT_SUBSET": "redundant_intersection",
    "EXCEPT_COMPLEMENT": "redundant_difference",
    "SELF_SEMIJOIN": "self_membership_scan",
    "SELF_ANTIJOIN": "self_exclusion_scan",
    "UNIQUE_SELF_JOIN": "distinct_key_join",
    "INT_TEXT_FILTER": "integer_text_roundtrip",
    "WINDOW_KEY_GROUP": "redundant_window_partition",
    "DISJOINT_RANGES": "split_range_scans",
    "COLLAPSE_GROUPS": "duplicate_aggregation",
}
# These projections are insensitive to the order of their input bag.
PROJECTIONS = (
    "count(*) AS n", "sum(k) AS total", "min(k) AS low", "max(k) AS high",
    "avg(k) AS typical", "count(DISTINCT k) AS cardinality",
    "min(k) AS low, max(k) AS high", "count(*) AS n, sum(k) AS total",
    "count(*) AS n, avg(k) AS typical", "sum(DISTINCT k) AS total",
    "count(*) AS n, min(k) AS low", "max(k) AS high, avg(k) AS typical",
    "count(DISTINCT k) AS cardinality, sum(k) AS total",
    "count(*) AS n, max(k) AS high, min(k) AS low",
    "avg(DISTINCT k) AS typical", "count(*) AS n, count(DISTINCT k) AS cardinality",
    "min(k) AS low, avg(k) AS typical", "sum(k) AS total, max(k) AS high",
    "sum(k) AS total, avg(k) AS typical, count(*) AS n",
    "count(*) AS n, sum(DISTINCT k) AS total",
    "max(k) AS high, count(DISTINCT k) AS cardinality",
    "min(k) AS low, sum(k) AS total, max(k) AS high",
    "avg(k) AS typical, count(DISTINCT k) AS cardinality",
    "count(*) AS n, min(k) AS low, sum(k) AS total",
)


def pair(rule, table, col, value, projection):
    """Caller supplies quoted identifiers and a validated integer or placeholder."""
    scan = f"SELECT {col} AS k FROM {table}"
    base = f"{scan} WHERE {col} >= {value}"
    unique = f"SELECT DISTINCT {col} AS k FROM {table} WHERE {col} >= {value}"
    if rule == "DROP_INNER_SORT":
        left, right = base + f" ORDER BY {col} DESC", base
    elif rule == "INLINE_SINGLE_CTE":
        left, right = f"WITH data AS MATERIALIZED ({scan}) SELECT k FROM data WHERE k >= {value}", base
    elif rule == "FOLD_SELF_UNION":
        left, right = f"{base} UNION {base}", unique
    elif rule == "INTERSECT_SUBSET":
        left, right = f"{scan} INTERSECT {base}", unique
    elif rule == "EXCEPT_COMPLEMENT":
        left = f"{scan} EXCEPT {scan} WHERE {col} < {value} OR {col} IS NULL"
        right = unique
    elif rule == "SELF_SEMIJOIN":
        left, right = f"{scan} WHERE {col} IN ({base})", base
    elif rule == "SELF_ANTIJOIN":
        left = (f"SELECT a.{col} AS k FROM {table} a WHERE a.{col} IS NOT NULL AND NOT EXISTS "
                f"(SELECT b.{col} FROM {table} b WHERE b.{col} = a.{col} AND b.{col} < {value})")
        right = base
    elif rule == "UNIQUE_SELF_JOIN":
        left = f"SELECT a.{col} AS k FROM {table} a JOIN ({unique}) d ON a.{col} = d.k"
        right = base
    elif rule == "INT_TEXT_FILTER":
        left, right = f"{scan} WHERE {col}::text::integer >= {value}", base
    elif rule == "WINDOW_KEY_GROUP":
        left = (f"SELECT DISTINCT {col} AS k, count(*) OVER (PARTITION BY {col}) AS freq "
                f"FROM {table} WHERE {col} >= {value}")
        right = unique
    elif rule == "DISJOINT_RANGES":
        left, right = f"{scan} WHERE {col} = {value} UNION ALL {scan} WHERE {col} > {value}", base
    elif rule == "COLLAPSE_GROUPS":
        left, right = f"SELECT k FROM ({base} GROUP BY {col}) d GROUP BY k", unique
    else:
        raise ValueError("unsupported aggregate rule")
    return tuple(f"SELECT {projection} FROM ({body}) src" for body in (left, right))
