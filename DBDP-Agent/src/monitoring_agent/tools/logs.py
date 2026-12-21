"""read_log: the PostgreSQL server log of the target, read from its log directory.

Name and parameters follow the DBA-Bench read_log tool the agent was evaluated with (log_type, lines, start_line,
end_line, match_key, start_timestamp/end_timestamp); the service has one log type, pg_log. The server must write
plain-text log files (logging_collector=on, log_destination=stderr) whose log_line_prefix starts with %m or %t, in
log_timezone UTC, into a directory this server can read. Only files matching the target's glob inside that
directory are read, newest last, at most MAX_SCAN_BYTES from the end. The result is sized to what the model sees
(limits.MODEL_RESULT_MAX_CHARS): the oldest lines are dropped first, or the last ones when start_line pages forward.
"""
import re
from datetime import datetime, timezone
from pathlib import Path

from monitoring_agent.tools.limits import MODEL_RESULT_MAX_CHARS, json_chars

LOG_TYPES = ("pg_log",)
DEFAULT_LINES = 100
MAX_LINES = 500
MAX_SCAN_BYTES = 8 * 1024 * 1024
TIME_FORMAT = "%Y-%m-%d %H:%M:%S"
_STAMP = re.compile(r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)(?:\.\d+)? ?([A-Za-z][A-Za-z0-9+:-]*)?")

DESCRIPTION = "Read the PostgreSQL server log of the current database"


def tool_schema():
    return {"type": "function", "function": {
        "name": "read_log",
        "description": DESCRIPTION,
        "parameters": {"type": "object", "properties": {
            "log_type": {"type": "string", "enum": list(LOG_TYPES), "description": "Log type, allowed values: pg_log"},
            "lines": {"type": "integer", "description": f"Maximum number of lines to return (default {DEFAULT_LINES}, "
                                                        f"at most {MAX_LINES}); the latest matching lines are returned"},
            "start_line": {"type": "integer", "description": "1-based start line number"},
            "end_line": {"type": "integer", "description": "1-based end line number"},
            "match_key": {"type": "string", "description": "Text log keyword (case-insensitive)"},
            "start_timestamp": {"type": "string", "description": (
                "UTC window start, format YYYY-MM-DD HH:mm:ss; must be provided together with end_timestamp")},
            "end_timestamp": {"type": "string", "description": (
                "UTC window end, format YYYY-MM-DD HH:mm:ss; must be provided together with start_timestamp")},
        }, "required": ["log_type"]},
    }}


class LogError(Exception):
    pass


def _int(args, key, default=None):
    value = args.get(key, default)
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)) or int(value) != value or value < 1:
        raise LogError(f"{key} must be a positive integer")
    return int(value)


def _time(value, key):
    try:
        return datetime.strptime(value, TIME_FORMAT).replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        raise LogError(f"{key} must be a UTC time in the format YYYY-MM-DD HH:mm:ss") from None


class PgLogReader:
    def __init__(self, target, max_chars=MODEL_RESULT_MAX_CHARS):
        self.target = target
        self.max_chars = max_chars

    def _files(self):
        folder = Path(self.target.log_dir)
        if not folder.is_dir():
            raise LogError("pg_log is not available: the log directory is not readable by the diagnosis server")
        root = folder.resolve()
        files = [p for p in folder.glob(self.target.log_glob) if p.is_file() and p.resolve().parent == root]
        if not files:
            raise LogError(f"pg_log is not available: no log files matching {self.target.log_glob}")
        return sorted(files, key=lambda p: (p.stat().st_mtime, p.name))

    def _lines(self):
        """Lines of the newest files, oldest first, within MAX_SCAN_BYTES; returns (lines, file names, cut)."""
        chunks, names, budget, cut = [], [], MAX_SCAN_BYTES, False
        for path in reversed(self._files()):
            size = path.stat().st_size
            with path.open("rb") as f:
                if size > budget:
                    f.seek(size - budget)
                    data = f.read()
                    data = data[data.find(b"\n") + 1:]  # drop the partial first line
                    cut = True
                else:
                    data = f.read()
            chunks.append(data.decode("utf-8", errors="replace"))
            names.append(path.name)
            budget -= len(data)
            if budget <= 0:
                cut = True
                break
        text = "".join(reversed(chunks))
        return text.splitlines(), list(reversed(names)), cut

    def read(self, args):
        try:
            return self._read(args)
        except LogError as exc:
            return {"status": "error", "log_type": args.get("log_type"), "error": str(exc)}

    def _read(self, args):
        if args.get("log_type") not in LOG_TYPES:
            raise LogError(f"log_type must be one of {', '.join(LOG_TYPES)}")
        limit = _int(args, "lines", DEFAULT_LINES)
        if limit > MAX_LINES:
            raise LogError(f"lines must be at most {MAX_LINES}")
        start_line, end_line = _int(args, "start_line"), _int(args, "end_line")
        if start_line and end_line and end_line < start_line:
            raise LogError("end_line must not be before start_line")
        start, end = args.get("start_timestamp"), args.get("end_timestamp")
        if (start is None) != (end is None):
            raise LogError("start_timestamp and end_timestamp must be provided together")
        if start is not None:
            start, end = _time(start, "start_timestamp"), _time(end, "end_timestamp")
        key = args.get("match_key")
        if key is not None and (not isinstance(key, str) or not key.strip()):
            raise LogError("match_key must be a non-empty string")

        lines, files, cut = self._lines()
        numbered = list(enumerate(lines, start=1))
        if start_line or end_line:
            numbered = [(n, line) for n, line in numbered if (not start_line or n >= start_line)
                        and (not end_line or n <= end_line)]
        warning = None
        if start is not None:
            kept, stamp, seen_stamp = [], None, False
            for n, line in numbered:
                hit = _STAMP.match(line)
                if hit:  # continuation lines (multi-line statements) keep the time of the line they continue
                    seen_stamp = True
                    stamp = datetime.strptime(hit.group(1), TIME_FORMAT).replace(tzinfo=timezone.utc)
                    if hit.group(2) and hit.group(2) != "UTC" and warning is None:
                        warning = f"log times are in {hit.group(2)}, not UTC; the window was compared as UTC"
                if stamp is not None and start <= stamp <= end:
                    kept.append((n, line))
            if not seen_stamp:
                raise LogError("log lines have no leading timestamp (log_line_prefix must start with %m or %t)")
            numbered = kept
        if key is not None:
            needle = key.lower()
            numbered = [(n, line) for n, line in numbered if needle in line.lower()]
        matched = len(numbered)
        newest = not start_line  # tail by default; start_line pages forward from that line
        numbered = numbered[-limit:] if newest else numbered[:limit]
        # Notes come before content so they survive even if something downstream cuts the text.
        head = {"status": "success", "log_type": "pg_log", "files": files, "total_lines": len(lines),
                "matched_lines": matched, "returned_lines": 0, "line_range": None, "truncated": matched > len(numbered)}
        if cut:
            head["scan_note"] = f"only the last {MAX_SCAN_BYTES // (1024 * 1024)} MiB of the log were scanned"
        if warning:
            head["warning"] = warning
        return self._fit(head, numbered, newest)

    def _fit(self, head, numbered, newest):
        """Keep as many lines as fit max_chars (newest first when tailing), then finish the result."""
        hint = ("Lines were dropped to fit the result size (" + ("oldest" if newest else "last") + " first); narrow "
                "the time window, add match_key, or page with start_line/end_line.")

        def build(kept, shortened):
            result = dict(head, returned_lines=len(kept),
                          line_range=[kept[0][0], kept[-1][0]] if kept else None,
                          truncated=head["truncated"] or shortened)
            if shortened:
                result["truncation_hint"] = hint
            result["content"] = "\n".join(line for _, line in kept)
            return result

        if json_chars(build(numbered, False)) <= self.max_chars:
            return build(numbered, False)
        budget = self.max_chars - json_chars(build([], True))
        order = reversed(numbered) if newest else iter(numbered)
        kept, used = [], 0
        for n, line in order:
            cost = json_chars(line) - 2 + 2  # the escaped line plus its escaped newline
            if used + cost > budget:
                break
            kept.append((n, line))
            used += cost
        if not kept and numbered:  # one line longer than the whole budget: show its start
            n, line = numbered[-1] if newest else numbered[0]
            kept = [(n, line[: max(budget // 2 - 40, 0)] + " [line cut]")]
        kept = sorted(kept)
        result = build(kept, True)
        while kept and json_chars(result) > self.max_chars:
            kept = kept[1:] if newest else kept[:-1]
            result = build(kept, True)
        return result
