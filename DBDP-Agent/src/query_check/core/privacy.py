"""What the model may see of the target's data: constants are masked before anything reaches the model.

The real SQL and values stay local. EXPLAIN and the measurement run with them, and the code-built parts of the result
(rewrite_request, the DBA report's sql and parameters) keep them. Only the model's view is masked, and it keeps the
shape of each constant (string or number, where a LIKE pattern's wildcards are) because that is often the diagnosis:

- sql_for_model: the SQL to check. PostgreSQL parser (pglast): a string becomes '?', a number ?, a LIKE/ILIKE/SIMILAR
  TO pattern keeps its % and _ ('%?'); the request's own $n stay as they are. Kept because they are not data and
  matter for the diagnosis: LIMIT/OFFSET counts (numbers only), ORDER BY/GROUP BY positions (also inside ROLLUP, CUBE
  and GROUPING SETS), NULL, true/false and interval qualifiers. If the SQL does not parse or print, the lexical rules
  below are used.
- mask_text: a fragment that may not parse (plan conditions, the first 200 characters of another session's query).
  Lexical rules: quoted strings (also E'', B'', X'', N'', U&'', $$..$$ and $tag$..$tag$) -> '?', numbers -> ?,
  comments removed; $n, names (t1) and "quoted identifiers" are kept.
- mask_log: a PostgreSQL log text (read_log content). Each line keeps its prefix (time, PID) and the timings
  (duration: N ms); the SQL after statement:/execute:/STATEMENT: and in parameters: gets the SQL rules, the message of
  ERROR/DETAIL/HINT/... the message rules below. A line it cannot read gets the SQL rules.
- evidence_for_model: a tool result, deny by default. Every string is masked with mask_text (SQL rules) unless its key
  is known not to hold the target's data (_SAFE_KEYS: names, ids, timestamps, codes, statuses, our own notes); those
  keep their numbers and only have quoted strings masked. error/message/detail/hint/reason get the message rules
  (mask_message): "..." and (...) are masked too, except an object name (column "c_birht", Key (email)=, f(integer)),
  and the SQL a full error text quotes on its next lines (LINE 1: ...) gets the SQL rules. A new field
  (log content, index expressions ...) is therefore masked until someone decides it is safe. Dict keys are not masked:
  no tool uses data as a key.

Not a complete anonymizer: table, column and index names are kept on purpose (the diagnosis needs them), and a value
written into a message without quotes or parentheses (a RAISE text, for example) is not recognized.
"""

import re

from pglast import ast, parse_sql
from pglast.enums import A_Expr_Kind
from pglast.stream import RawStream
from pglast.visitors import Visitor

NOTE = ("Privacy: constant values in the SQL, in plan conditions, in logs and in other sessions' query texts are "
        "replaced before you see them: a string with '?', a number with ?, and a LIKE pattern keeps only its % and _ "
        "('%?'). $n are the request's own parameters. LIMIT/OFFSET counts and ORDER BY/GROUP BY positions are kept. "
        "The measurements ran with the real values. Do not ask for or guess the hidden values.")


def _kept(ancestors, node):
    """Constants that are not data: NULL, booleans, interval qualifiers, LIMIT/OFFSET, ORDER BY/GROUP BY positions."""
    if node.isnull or isinstance(node.val, ast.Boolean):
        return True
    parent = ancestors.node
    number = isinstance(node.val, ast.Integer)
    if isinstance(parent, ast.SelectStmt) and ancestors.member in ("limitCount", "limitOffset") and number:
        return True
    if isinstance(parent, ast.SortBy) and ancestors.member == "node" and number:
        return True
    if number and _group_position(ancestors):
        return True
    # Integer type modifiers are not data: numeric(10,2), varchar(10), INTERVAL DAY. A string there
    # (numeric('...', 2)) is masked like any other: the query still runs its baseline and reaches the model (#43 review)
    if number and isinstance(parent, tuple) and ancestors.parent is not None:
        holder = ancestors.parent.node
        if isinstance(holder, ast.TypeName) and holder.typmods is parent:
            return True
    return False


def _group_position(ancestors):
    """A constant that is itself a GROUP BY item, directly or inside ROLLUP/CUBE/GROUPING SETS (GROUP BY ROLLUP(1))."""
    a = ancestors
    while a is not None and isinstance(a.node, (tuple, ast.GroupingSet)):
        holder = a.parent.node if a.parent is not None else None
        if isinstance(a.node, tuple) and isinstance(holder, ast.SelectStmt):
            return holder.groupClause is a.node
        a = a.parent
    return False


_LIKE_KINDS = {A_Expr_Kind.AEXPR_LIKE, A_Expr_Kind.AEXPR_ILIKE, A_Expr_Kind.AEXPR_SIMILAR}
_LIKE_OPERATORS = {"~~", "~~*", "!~~", "!~~*"}
_ESCAPE_FUNCTIONS = {"like_escape", "similar_to_escape", "similar_escape"}


def _is_pattern(ancestors):
    """The string is the pattern of LIKE/ILIKE/SIMILAR TO (also through a cast, ESCAPE or the ~~ operators)."""
    a = ancestors
    while a is not None:
        node = a.node
        if isinstance(node, ast.TypeCast):
            a = a.parent
        elif isinstance(node, tuple) and a.member == 0 and a.parent is not None \
                and isinstance(a.parent.node, ast.FuncCall) and a.parent.member == "args" \
                and a.parent.node.funcname[-1].sval in _ESCAPE_FUNCTIONS:
            a = a.parent.parent
        elif isinstance(node, ast.A_Expr) and a.member == "rexpr":
            return node.kind in _LIKE_KINDS or (node.kind == A_Expr_Kind.AEXPR_OP
                                                and node.name[-1].sval in _LIKE_OPERATORS)
        else:
            return False
    return False


def like_shape(pattern):
    """'demo@example.com' -> '%?': keeps the wildcards % and _, every run of other characters (also escaped ones) -> ?"""
    out, i = [], 0
    while i < len(pattern):
        c = pattern[i]
        if c in "%_":
            out.append(c)
            i += 1
            continue
        i += 2 if c == "\\" else 1
        if not out or out[-1] != "?":
            out.append("?")
    return "".join(out)


# A masked number is printed as a parameter with this offset and then replaced with ?: pglast cannot print a bare ?
# (a request has at most 65535 parameters, so a 9-digit $9xxxxxxxx is never one of its own; up to 99,999,999 constants)
_NUMBER_MARK = 900_000_000
_NUMBER_RE = re.compile(r"\$9\d{8}(?!\d)")


def sql_for_model(sql):
    """The SQL with its data constants masked: string -> '?', number -> ?, LIKE pattern -> its wildcards ('%?')."""
    try:
        statements = parse_sql(sql)
        count = [0]

        class Mask(Visitor):
            def visit_A_Const(self, ancestors, node):
                if _kept(ancestors, node):
                    return None
                if isinstance(node.val, (ast.Integer, ast.Float)):
                    count[0] += 1
                    return ast.ParamRef(number=_NUMBER_MARK + count[0])
                shape = like_shape(node.val.sval) if isinstance(node.val, ast.String) and _is_pattern(ancestors) else "?"
                return ast.A_Const(val=ast.String(sval=shape))

        Mask()(statements)
        return _NUMBER_RE.sub("?", RawStream()(statements))
    except Exception:  # noqa: BLE001 - any parser or printer failure falls back to the lexical rules
        return mask_text(sql)


def mask_text(text, *, numbers=True, double_quoted=False):
    """Lexical masking of a SQL fragment (see the module docstring). numbers=False keeps numbers (plain sentences).
    double_quoted=True also masks "..." and (...) (PostgreSQL error messages quote values that way), except an object
    name after a word like column/relation/table (column "c_birht" does not exist); double_quoted="all" masks every
    "..." (text of an unknown format)."""
    if not isinstance(text, str):
        return text
    return _scan(text, numbers, double_quoted)[0]


def _scan(text, numbers, double_quoted, stop_at_newline=False):
    """mask_text's scanner. Returns (masked text, position where it stopped). stop_at_newline stops at a line break
    outside a value (a message's first line ends there; a value's own line breaks never stop it)."""
    out, i, n, last = [], 0, len(text), 0
    while i < n:
        if stop_at_newline and "\n" in text[last:i]:
            # The value just masked ended past a line break: what is left is a following line, which
            # _message_block masks with the SQL rules (it may be the middle of a SQL line, #43 review)
            break
        last = i
        c = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if stop_at_newline and c == "\n":
            break
        if numbers and c == "-" and nxt == "-":
            end = text.find("\n", i)
            i = n if end < 0 else end
        elif numbers and c == "/" and nxt == "*":
            depth, i = 0, i
            while i < n:
                if text.startswith("/*", i):
                    depth, i = depth + 1, i + 2
                elif text.startswith("*/", i):
                    depth, i = depth - 1, i + 2
                    if depth == 0:
                        break
                else:
                    i += 1
            out.append(" ")
        elif c == "'" and not numbers and i > 0 and text[i - 1].isalpha() and nxt.isalpha():
            # In a sentence an apostrophe between letters (Kim's, doesn't) is not a string. Treating it as one would
            # pair it with the next quote and leave the real literal after it unmasked.
            out.append(c)
            i += 1
        elif c == "'":
            i = _string(text, i, i, False, numbers, out)
        elif c == '"' and not numbers and not double_quoted:
            # In a sentence a double quote is just punctuation: keep reading inside it (조건 "city = 'Seoul'")
            out.append(c)
            i += 1
        elif c == "(" and double_quoted is True:
            end = _closing(text, i)
            if end >= 0 and _named_list(text, i, end):
                out.append(text[i:end + 1])
                i = end + 1
                continue
            # A value. PostgreSQL puts the value's own parentheses in as they are (Failing row contains (alpha)beta,
            # demo@example.com)), so the first ) is not its end: mask to the last ) of the message (wider when unsure).
            # None (a cut message: Failing row contains (31337, kim): mask to the end
            close = text.rfind(")")
            out.append("(?" if close < i else "(?)")
            i = n if close < i else close + 1
        elif c == '"':
            end = text.find('"', i + 1)
            while end >= 0 and end + 1 < n and text[end + 1] == '"':
                end = text.find('"', end + 2)
            if end < 0 and double_quoted:
                # A cut value ("private... [line cut]): no closing quote, so it runs to the end. Mask it all
                out.append('"?')
                i = n
            elif end < 0:
                out.append(c)
                i += 1
            else:
                inner = text[i + 1:end]
                keep = not double_quoted or (double_quoted is True and _named_object("".join(out), inner))
                out.append(text[i:end + 1] if keep else '"?"')
                i = end + 1
        elif c == "$":
            # Also in sentences and messages: a $$...$$ function body in an error carries values too
            m = re.match(r"\$(\d+)", text[i:])
            if m:
                out.append(m.group(0))
                i += len(m.group(0))
                continue
            m = _DOLLAR_TAG.match(text, i)
            if m:
                close = text.find(m.group(0), i + len(m.group(0)))
                out.append("'?'")
                i = n if close < 0 else close + len(m.group(0))
            else:
                out.append(c)
                i += 1
        elif c.isalpha() or c == "_":
            if nxt == "'" and c in "eEbBxXnN":
                i = _string(text, i + 1, i, c in "eE", numbers, out)
            elif c in "uU" and nxt == "&" and text[i + 2:i + 3] == "'":
                i = _string(text, i + 2, i, False, numbers, out)
            else:
                j = i
                while j < n and (text[j].isalnum() or text[j] in "_$"):
                    j += 1
                out.append(text[i:j])
                i = j
        elif numbers and (c.isdigit() or (c == "." and nxt.isdigit())):
            while i < n and (text[i].isalnum() or text[i] in "._"):
                i += 1
            out.append("?")
        else:
            out.append(c)
            i += 1
    return "".join(out), i


# PostgreSQL scan.l: dolq_start [A-Za-z\200-\377_], dolq_cont [A-Za-z\200-\377_0-9]. Every non-ASCII character counts
# as a tag character ($태그$, $💳$, combining marks), digits only after the first one ($1 is a parameter).
_DOLLAR_TAG = re.compile("\\$(?:[A-Za-z_\u0080-\U0010ffff][A-Za-z0-9_\u0080-\U0010ffff]*)?\\$")
_NAME_LIST = re.compile(r"\s*[A-Za-z_][A-Za-z0-9_$.]*(\s+[A-Za-z_][A-Za-z0-9_$.]*)*"
                        r"(\s*,\s*[A-Za-z_][A-Za-z0-9_$.]*(\s+[A-Za-z_][A-Za-z0-9_$.]*)*)*\s*")


def _closing(text, start):
    """Position of the ) that closes the ( at start, or -1."""
    depth = 0
    for j in range(start, len(text)):
        if text[j] == "(":
            depth += 1
        elif text[j] == ")":
            depth -= 1
            if depth == 0:
                return j
    return -1


def _named_list(text, start, end):
    """In a message, (...) holds names, not values, only as the key columns of Key (email)=(...) or as the argument
    types of a function f(integer, character varying). Anything else (Failing row contains (31337, kim)) is masked."""
    if not _NAME_LIST.fullmatch(text[start + 1:end]):
        return False
    after_key = text[end + 1:end + 3] == "=(" and text[:start].rstrip().endswith("Key")
    function_types = start > 0 and (text[start - 1].isalnum() or text[start - 1] == "_")
    return after_key or function_types


_IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_$]*(\.[A-Za-z_][A-Za-z0-9_$]*)*")
_OBJECT_WORD = re.compile(r"(?i)\b(column|columns|relation|table|schema|function|type|index|constraint|view|sequence|"
                          r"database|role|operator|reference|entry for table|alias|cursor|trigger|extension)\s*$")


def _named_object(before, inner):
    """In an error message, "..." is an object name (column "c_birht" does not exist), not a value, only when the
    word before it names an object and the inside looks like an identifier. Anything else may be a value: masked."""
    return bool(_IDENTIFIER.fullmatch(inner)) and bool(_OBJECT_WORD.search(before[-40:]))


def _string(text, quote, start, escape, sql, out):
    """Masks the string whose opening quote is at `quote` (prefix from `start`). Returns the next position.
    Unclosed: a SQL fragment is masked to the end; a sentence keeps the apostrophe (it's)."""
    i, n = quote + 1, len(text)
    while i < n:
        if escape and text[i] == "\\":
            i += 2
        elif text[i] == "'":
            if i + 1 < n and text[i + 1] == "'":
                i += 2
            else:
                out.append("'?'")
                return i + 1
        else:
            i += 1
    if sql:
        out.append("'?'")
        return n
    out.append(text[start:quote + 1])
    return quote + 1


_LOG_LINE = re.compile(r"(?P<prefix>\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d[^'\"]*?)"
                       r"(?P<level>LOG|ERROR|FATAL|PANIC|WARNING|NOTICE|INFO|DEBUG\d?|DETAIL|HINT|CONTEXT|STATEMENT|"
                       r"QUERY|LOCATION):(?P<space>\s+)(?P<body>.*)")
_DURATION = re.compile(r"duration: [\d.]+ ms\s*")
_SQL_HEAD = re.compile(r"(statement|(?:execute|parse|bind) [^:]*): ")


def _log_body(level, body):
    """SQL entries are masked whole. A message keeps its numbers on its first line only: the lines after it (the
    statements of a deadlock DETAIL, for example) get the SQL rules."""
    if level in ("STATEMENT", "QUERY"):
        return mask_text(body)
    if level == "DETAIL" and body.startswith("parameters: "):
        return "parameters: " + mask_text(body[len("parameters: "):])
    if level == "LOG":
        duration = _DURATION.match(body)
        head = duration.group(0) if duration else ""
        rest = body[len(head):]
        sql = _SQL_HEAD.match(rest)
        if sql:
            return head + sql.group(0) + mask_text(rest[sql.end():])
        if duration and not rest:
            return head
    return mask_message(body)


# Case-sensitive on purpose (a following SQL line may start with where:). psql (DETAIL:) and JDBC (Detail:, Position:)
# forms; the same list as DBDP-Server SqlMasker.MESSAGE_LINE.
_MESSAGE_LINE = re.compile(r"(DETAIL|HINT|CONTEXT|WHERE|ERROR|WARNING|NOTICE|Detail|Hint|Where|Position|Location|"
                           r"Server SQLState):\s+")
_SQL_LINE = re.compile(r"(LINE \d+|QUERY|STATEMENT):\s+")


def mask_message(text):
    """A PostgreSQL message (an error text or a log entry's message) as the model may see it. The first line and the
    DETAIL:/HINT:/CONTEXT: lines get the message rules: numbers stay, "..." and (...) are masked unless they name an
    object. The SQL a full error text quotes (LINE 1: ..., QUERY: ...) and any other following line (the statements of
    a deadlock DETAIL, the caret line) get the SQL rules.

    A prefixed line and the unprefixed lines after it are read as one block: a value with a line break in it is quoted
    as it is ("a<newline>b"), so splitting into lines first would leave both halves unmasked (#43 review)."""
    if not isinstance(text, str):
        return text
    lines = text.split("\n")
    out, i = [], 0
    while i < len(lines):
        j = i + 1
        while j < len(lines) and not _prefixed(lines[j]):
            j += 1
        block = "\n".join(lines[i:j])
        if i == 0:
            out.append(_message_block(block))
        else:
            body = block.lstrip()
            indent = block[:len(block) - len(body)]
            m = _MESSAGE_LINE.match(body)
            if m:
                out.append(indent + m.group(0) + _message_block(body[m.end():]))
            else:
                m = _SQL_LINE.match(body)
                out.append(indent + m.group(0) + mask_text(body[m.end():]))
        i = j
    return "\n".join(out)


def _prefixed(line):
    body = line.lstrip()
    return bool(_MESSAGE_LINE.match(body) or _SQL_LINE.match(body))


def _message_block(block):
    """Message rules up to the first line break outside a value; the lines after it get the SQL rules. A value that
    ends on a later line hands the rest of that line to the SQL rules too."""
    head, stop = _scan(block, False, True, stop_at_newline=True)
    if stop >= len(block):
        return head
    return head + "\n" + mask_text(block[stop + 1:]) if block[stop] == "\n" else head + mask_text(block[stop:])


def mask_log(content):
    """A PostgreSQL log text as the model may see it (see the module docstring). A line without a log prefix continues
    the entry before it (a multi-line statement), so the entry is masked as a whole and quotes pair across lines; the
    prefix and the timings stay, SQL gets the SQL rules, messages the message rules, text before the first prefix the
    SQL rules."""
    if not isinstance(content, str):
        return content
    entries = []  # [head match or None, [body lines]]
    for line in content.split("\n"):
        m = _LOG_LINE.match(line)
        if m:
            entries.append([m, [m["body"]]])
        elif entries:
            entries[-1][1].append(line)
        else:
            entries.append([None, [line]])
    out = []
    for m, body in entries:
        text = "\n".join(body)
        # Text without the stderr prefix (csvlog, jsonlog, another format): its "..." may hold values, mask them all
        out.append(mask_text(text, double_quoted="all") if m is None else
                   m["prefix"] + m["level"] + ":" + m["space"] + _log_body(m["level"], text))
    return "\n".join(out)


# Keys whose strings are not the target's data: identifiers, timestamps, codes and the tools' own wording. Numbers in
# them are kept (rows, ms, versions, queryids). Anything not listed is treated as SQL (see the module docstring).
# A key here is safe in every tool result, not only the one it was added for: before a new result field reuses one of
# these names (from, to, start, command, of, setting, ...) for the target's data, rename it or drop the key from here.
_SAFE_KEYS = {
    "id", "evidence_id", "oid", "queryid", "queryids", "request_hash", "target", "target_id",
    "name", "names", "schema", "schema_name", "table", "tables", "relation", "relations", "index", "indexes_used",
    "alias", "node", "join", "strategy", "role", "method", "keys", "include", "columns", "views", "shared_tables",
    "unresolved", "files", "file", "line_range",
    "kind", "type", "mode", "status", "source", "code", "log_type", "metric_type", "purpose", "persistence", "via",
    "state", "wait_event", "wait_event_type", "unit",
    "observed_at", "start_timestamp", "end_timestamp", "timestamp", "timestamps", "at", "server_version",
    "requested_start", "requested_end", "metric",
    # Statistics times of the catalog, not the target's data: whether statistics are stale or an index is used (#71).
    "last_analyze", "last_autoanalyze", "last_idx_scan",
    # Server settings (pg_settings name, setting, unit, source) on the execution plan: configuration, not data (#71).
    "setting", "of",
    # Collected history (#71, backend fields in snake case): times, statuses and lock modes, not data. query stays masked.
    "from", "to", "start", "last_seen", "first_seen", "watched_since", "analyzed_at", "history_status", "tracking",
    "lock_type", "lock_modes", "command", "sql_tables", "not_found", "shortened", "query_id", "query_ids",
    "note", "notes", "observed", "shown", "scanned", "not_scanned", "excluded", "matched_by", "measurement_conditions",
    "counters", "truncation_hint", "description", "incomplete", "through_views", "through_partitions",
}
_MESSAGE_KEYS = {"error", "message", "detail", "hint", "reason"}


def _mode(key):
    k = str(key).lower()
    if k in _MESSAGE_KEYS:
        return "message"
    return "safe" if k in _SAFE_KEYS else "sql"


def _mask_value(value, mode):
    if isinstance(value, str):
        return mask_message(value) if mode == "message" else mask_text(value, numbers=mode == "sql")
    if isinstance(value, list):
        return [_mask_value(v, mode) for v in value]
    if isinstance(value, dict):
        return {k: mask_log(v) if k == "content" and "log_type" in value else _mask_value(v, _mode(k))
                for k, v in value.items()}
    return value


def evidence_for_model(value):
    """A tool result as the model may see it: a masked copy (the provider's result is not changed). Deny by default:
    strings under keys outside _SAFE_KEYS are masked as SQL."""
    return _mask_value(value, "safe")
