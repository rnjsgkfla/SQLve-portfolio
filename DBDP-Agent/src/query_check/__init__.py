"""Query check agent (issue #3, docs/query-check.md).

A developer submits a SQL statement and its intent; the agent looks at its execution plan, the schema of its tables,
the existing statements on those tables and the operational logs, and judges where the statement would bottleneck.
It always returns a DBA report with a fixed-rule conclusion (rewrite_recommended / ops_action / no_issue /
needs_review), plus the rewrite agent's request when a rewrite is recommended. It never changes the target.

A separate agent from monitoring_agent (own prompt, tools, input, output and API). It reuses monitoring_agent's
read-only executor, SQL policy, plan summarizer, log reader, metrics client and credential redaction as a library.
"""
