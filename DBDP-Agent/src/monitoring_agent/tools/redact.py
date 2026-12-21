"""Credentials hidden from tool results before the model (and the saved transcript) sees them.

PostgreSQL keeps passwords in clear text in places the agent reads:
- the server log records CREATE/ALTER ROLE ... PASSWORD '...' when log_statement is ddl or all, and records every
  failed statement (log_min_error_statement, default ERROR) whatever log_statement is;
- pg_stat_statements stores the text of those utility statements, literal included (checked on PostgreSQL 18.7).
This hides password literals, password=... in connection strings and the password of postgres:// URIs. It is not the
general masking of data values (api-spec 7, undecided), only credentials.
"""
import re

REDACTED = "<redacted>"
_PATTERNS = (
    # PASSWORD 'x', ENCRYPTED PASSWORD 'x', OPTIONS (password 'x'); '' escapes and E'' strings
    (re.compile(r"(\bpassword\s+)E?'(?:[^']|'')*'", re.IGNORECASE), r"\1'" + REDACTED + "'"),
    # password=x in a connection string (CREATE SUBSCRIPTION ... CONNECTION '...', dblink, postgres_fdw)
    (re.compile(r"(\bpassword\s*=\s*)(?:''.*?''|'(?:[^'\\]|\\.)*'|[^\s'\";,)]+)", re.IGNORECASE), r"\1" + REDACTED),
    (re.compile(r"(\bpostgres(?:ql)?://[^:/@\s]+:)[^@\s]+(@)", re.IGNORECASE), r"\1" + REDACTED + r"\2"),
)


def redact_text(text):
    """(text with credentials replaced, number of replacements)."""
    total = 0
    for pattern, replacement in _PATTERNS:
        text, count = pattern.subn(replacement, text)
        total += count
    return text, total


def redact(value):
    """(value with credentials replaced in every string inside it, number of replacements)."""
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, list):
        items = [redact(v) for v in value]
        return [v for v, _ in items], sum(n for _, n in items)
    if isinstance(value, dict):
        items = {k: redact(v) for k, v in value.items()}
        return {k: v for k, (v, _) in items.items()}, sum(n for _, n in items.values())
    return value, 0
