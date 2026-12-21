"""Rule-based bottleneck signals of a plan, computed by code (no LLM).

Codes are the backend's (DBDP-Server docs/ai-contract.md). Node ids follow monitoring_agent.tools.plans.summarize
(pre-order, starting at 1), so a signal's node_id points at the same node in the plan summary.
"""
SEQ_SCAN_LARGE_ROWS = 100_000
ROW_ESTIMATE_FACTOR = 10
ROWS_REMOVED_FACTOR = 10
MIN_ROWS = 1000  # ratios below this many rows are noise

DESCRIPTIONS = {
    "SEQ_SCAN_LARGE": "Seq Scan reads at least 100,000 rows (table size estimate when not measured)",
    "DISK_SORT": "Sort spilled to disk",
    "HASH_MULTI_BATCH": "Hash table split into several batches",
    "TEMP_IO": "Node read or wrote temporary files",
    "ROW_ESTIMATE_OFF": "Actual rows differ from the estimate by 10x or more (measured only)",
    "ROWS_REMOVED_HIGH": "Rows removed by the filter are at least 10x the rows kept (measured only)",
    "WORKERS_NOT_LAUNCHED": "Fewer parallel workers launched than planned (measured only)",
}


def _node_signals(node, measured, table_rows):
    found = []
    loops = node.get("Actual Loops") or 1
    if node.get("Node Type") == "Seq Scan":
        if measured:
            read = ((node.get("Actual Rows") or 0) + (node.get("Rows Removed by Filter") or 0)) * loops
        else:
            read = max(node.get("Plan Rows") or 0, table_rows.get(node.get("Relation Name")) or 0)
        if read >= SEQ_SCAN_LARGE_ROWS:
            found.append("SEQ_SCAN_LARGE")
    if node.get("Sort Space Type") == "Disk" or "external" in str(node.get("Sort Method", "")).lower():
        found.append("DISK_SORT")
    if (node.get("Hash Batches") or 0) > 1:
        found.append("HASH_MULTI_BATCH")
    if (node.get("Temp Written Blocks") or 0) > 0 or (node.get("Temp Read Blocks") or 0) > 0:
        found.append("TEMP_IO")
    if measured and "Actual Rows" in node:
        actual, estimated = node.get("Actual Rows") or 0, node.get("Plan Rows") or 0
        if estimated and max(actual, estimated) >= MIN_ROWS:
            ratio = max(actual, 1) / estimated
            if ratio >= ROW_ESTIMATE_FACTOR or ratio <= 1 / ROW_ESTIMATE_FACTOR:
                found.append("ROW_ESTIMATE_OFF")
        removed = node.get("Rows Removed by Filter") or 0
        if removed >= MIN_ROWS and removed >= ROWS_REMOVED_FACTOR * max(actual, 1):
            found.append("ROWS_REMOVED_HIGH")
        if node.get("Workers Planned") and (node.get("Workers Launched") or 0) < node["Workers Planned"]:
            found.append("WORKERS_NOT_LAUNCHED")
    return found


def plan_signals(plan_json, table_rows=None):
    """[{"node_id", "node", "relation", "code"}] for EXPLAIN (FORMAT JSON) output ([{"Plan": ...}])."""
    table_rows = table_rows or {}
    top = plan_json[0] if isinstance(plan_json, list) else plan_json
    measured = "Execution Time" in top
    signals, counter = [], [0]

    def walk(node):
        counter[0] += 1
        node_id = counter[0]
        for code in _node_signals(node, measured, table_rows):
            signals.append({"node_id": node_id, "node": node.get("Node Type"), "relation": node.get("Relation Name"),
                            "code": code})
        for child in node.get("Plans") or []:
            walk(child)

    walk(top["Plan"])
    return signals
