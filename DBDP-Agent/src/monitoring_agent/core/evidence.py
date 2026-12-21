"""Public tool metadata; row values, logs, plans and error text stay local."""


def tool_metadata(item):
    """Allowlist metadata from either a legacy snapshot or a metadata-only item."""
    result = item.get("result")
    source = result if isinstance(result, dict) else item
    rows = source.get("result") if isinstance(result, dict) else None
    count = len(rows) if isinstance(rows, list) else source.get("rows")
    return {
        "id": item["id"], "tool": item["tool"],
        "observed_at": item.get("observed_at"),
        "status": source.get("status") if source.get("status") in {"success", "error"} else "unknown",
        "rows": count if type(count) is int and count >= 0 else None,
        "truncated": source.get("truncated") is True,
    }
