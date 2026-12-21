"""Which check a query_check tool session is bound to.

With a tool session the tools run the SQL the session was issued for, not the request's: the backend binds sql,
parameters and latency target when it issues the session. The tool server returns check_digest() of its binding in
the initialize result's _meta, and the agent compares it with the digest of its own request before any call, so a
report never pairs the request's SQL with another statement's plans. DBDP-MCP imports this function (it pins this
repository), so the digest has one definition.
"""
import hashlib
import json


def check_digest(target_id, sql, parameters, latency_target_ms):
    """sha256 (hex) of a check's binding. latency_target_ms is the effective target, after defaults: it also sets the
    staging measurement's time limit, so a default that differs between the two sides is a different check."""
    payload = {"target_id": target_id, "sql": sql, "parameters": parameters or {},
               "latency_target_ms": int(latency_target_ms)}
    text = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False, default=str)
    return hashlib.sha256(text.encode()).hexdigest()
