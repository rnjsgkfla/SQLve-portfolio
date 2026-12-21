"""Closed whole-query PostgreSQL patterns for the catalog_sales pilot.

Only the shared integer quantity cutoff may vary. Ordering, null handling,
aggregation, aliases, relations and all other expressions are part of the match.
"""
from typing import Literal, get_args

SalesRule = Literal["window_group", "window_sorted", "groupmerge_fusion", "groupmerge_keyset",
                    "sort_direct", "sort_filters", "sort_push",
                    "window_inline_sorted_cte", "window_collapse_partition",
                    "join_inline_sorted_cte", "join_fuse_group_scans",
                    "union_inline_sorted_cte", "union_fold_complements"]
RULES = get_args(SalesRule)
COMPOUND_CAUSES = {
    "window_inline_sorted_cte": "unused_aggregate_sort",
    "window_collapse_partition": "redundant_window_partition",
    "join_inline_sorted_cte": "unused_aggregate_sort",
    "join_fuse_group_scans": "duplicate_aggregation",
    "union_inline_sorted_cte": "unused_aggregate_sort",
    "union_fold_complements": "duplicate_union_scan",
}
CAUSES = {
    "window_group": "redundant_window_partition",
    "window_sorted": "redundant_window_partition",
    "groupmerge_fusion": "duplicate_aggregation",
    "groupmerge_keyset": "duplicate_aggregation",
    "sort_direct": "unused_aggregate_sort",
    "sort_filters": "unused_aggregate_sort",
    "sort_push": "unused_aggregate_sort",
    **COMPOUND_CAUSES,
}


def compound_pair(rule, cutoff):
    # Each candidate edits one of two independent operations on the same input.
    key, q = "cs_item_sk", "cs_quantity"
    price, profit = "cs_ext_sales_price", "cs_net_profit"
    projection = f"{key},{q},{price},{profit}"
    scan = f"SELECT {projection} FROM catalog_sales WHERE {q}<={cutoff}"
    sorted_cte = f"WITH s AS MATERIALIZED ({scan} ORDER BY {profit},{price}) "
    inline_cte = f"WITH s AS NOT MATERIALIZED ({scan}) "
    if rule.startswith("window_"):
        original = (f"SELECT DISTINCT {q},sum({profit}) OVER (PARTITION BY {q}) AS margin,"
                    f"count({price}) OVER (PARTITION BY {q}) AS priced FROM s ORDER BY {q}")
        reduced = f"SELECT {q},sum({profit}) AS margin,count({price}) AS priced FROM s GROUP BY {q} ORDER BY {q}"
    elif rule.startswith("join_"):
        original = (f"SELECT count(*) AS groups,sum(a.margin) AS margin,sum(b.priced) AS priced "
                    f"FROM (SELECT {key},sum({profit}) AS margin FROM s GROUP BY {key}) a "
                    f"JOIN (SELECT {key},count({price}) AS priced FROM s GROUP BY {key}) b USING ({key})")
        reduced = (f"SELECT count(*) AS groups,sum(margin) AS margin,sum(priced) AS priced "
                   f"FROM (SELECT {key},sum({profit}) AS margin,count({price}) AS priced FROM s "
                   f"WHERE {key} IS NOT NULL GROUP BY {key}) g")
    else:
        original = (f"SELECT sum(n)::bigint AS n,sum(total) AS total FROM "
                    f"(SELECT count(*) AS n,sum({price}) AS total FROM s WHERE {profit} IS NULL UNION ALL "
                    f"SELECT count(*) AS n,sum({price}) AS total FROM s WHERE {profit} IS NOT NULL) u")
        reduced = f"SELECT count(*) AS n,sum({price}) AS total FROM s"
    tuned = inline_cte + original if rule.endswith("inline_sorted_cte") else sorted_cte + reduced
    return sorted_cte + original, tuned


def pair(rule, cutoff):
    if rule not in RULES or type(cutoff) is not int:
        raise ValueError("unsupported sales rule or cutoff")
    if rule in COMPOUND_CAUSES:
        return compound_pair(rule, cutoff)
    q, price, key, profit = "cs_quantity", "cs_ext_sales_price", "cs_item_sk", "cs_net_profit"
    table = "catalog_sales"
    aggregate = f"sum({price}) AS total,count(*) AS n"
    if rule.startswith("window_"):
        original = (f"SELECT DISTINCT {q},sum({price}) OVER (PARTITION BY {q}) AS total,"
                    f"count(*) OVER (PARTITION BY {q}) AS n FROM {table} WHERE {q}<={cutoff} ORDER BY {q}")
        scan = (f"{table} WHERE {q}<={cutoff}" if rule == "window_group" else
                f"(SELECT {q},{price} FROM {table} WHERE {q}<={cutoff} ORDER BY {q}) AS g")
        return original, f"SELECT {q},{aggregate} FROM {scan} GROUP BY {q} ORDER BY {q}"
    if rule.startswith("groupmerge_"):
        base = f"FROM {table} WHERE {q}<={cutoff}"
        original = (f"SELECT count(*) AS groups,sum(x.revenue) AS revenue,sum(y.profit) AS profit "
                    f"FROM (SELECT {key},sum({price}) AS revenue {base} GROUP BY {key}) x "
                    f"JOIN (SELECT {key},sum({profit}) AS profit {base} GROUP BY {key}) y USING ({key})")
        if rule == "groupmerge_fusion":
            tuned = (f"SELECT count(*) AS groups,sum(revenue) AS revenue,sum(profit) AS profit "
                     f"FROM (SELECT {key},sum({price}) AS revenue,sum({profit}) AS profit "
                     f"{base} AND {key} IS NOT NULL GROUP BY {key}) z")
        else:
            tuned = (f"WITH g AS (SELECT {key},sum({price}) AS r,sum({profit}) AS s {base} GROUP BY {key}) "
                     f"SELECT count({key}) AS groups,sum(r) FILTER (WHERE {key} IS NOT NULL) AS revenue,"
                     f"sum(s) FILTER (WHERE {key} IS NOT NULL) AS profit FROM g")
        return original, tuned
    original = (f"WITH q AS MATERIALIZED (SELECT {price},{q} FROM {table} ORDER BY {price},{q}) "
                f"SELECT {aggregate} FROM q WHERE {q}>{cutoff}")
    if rule == "sort_direct":
        tuned = f"SELECT {aggregate} FROM {table} WHERE {q}>{cutoff}"
    elif rule == "sort_filters":
        tuned = (f"SELECT sum({price}) FILTER (WHERE {q}>{cutoff}) AS total,"
                 f"count(*) FILTER (WHERE {q}>{cutoff}) AS n FROM {table}")
    else:
        tuned = (f"WITH q AS MATERIALIZED (SELECT {price} FROM {table} WHERE {q}>{cutoff}) "
                 f"SELECT {aggregate} FROM q")
    return original, tuned
