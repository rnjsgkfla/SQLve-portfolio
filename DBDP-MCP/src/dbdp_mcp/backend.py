"""Tool sessions issued by the backend (DBDP-Server, /internal/v1/tool-sessions).

The backend owns the target databases' connection details and decides which target a session may use. An agent only
gets a bearer token. On the first call with a token this server asks the backend (introspect, X-Service-Key) and gets
the session (purpose, tools, check, expiry, call limit) and its target's connection, which it keeps in memory for the
session only: never in a file, a log line or the audit log. The token is checked again every `recheck_seconds`; when
the backend has ended the session, this server closes it and its target connection (fail closed: if the backend
cannot be reached, calls are refused).

The target may also name its metric source (target.metrics: Prometheus) and its PostgreSQL log files (target.logs).
query_metrics and read_log are offered only when they are given and valid, and only for sources this server allows:
a Prometheus URL listed in DBDP_MCP_METRICS_URLS, a log directory under one of DBDP_MCP_LOG_ROOTS. So the backend
cannot point this server at other hosts or at its other files (e.g. the audit logs). Malformed or unlisted values close
that tool for the session, they do not fail it.
"""
import dataclasses
import logging
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

import httpx
from monitoring_agent.config import _SELECTOR, ENVIRONMENTS, Target  # same selector rule as targets.toml
from psycopg.conninfo import make_conninfo

log = logging.getLogger("dbdp_mcp.backend")

INTROSPECT_PATH = "/internal/v1/tool-sessions/introspect"
HISTORY_PATH = "/internal/v1/tool-sessions/history/"   # + "query" | "table" (DBDP-Server#159)


class BackendUnavailable(RuntimeError):
    """The backend did not answer the introspect call."""


_NAME_UNSAFE = re.compile(r"[^A-Za-z0-9_:]")


class InvalidBackendSession(ValueError):
    """The backend's session cannot be served by this server (e.g. EXPLAIN ANALYZE allowed on production)."""


@dataclasses.dataclass(frozen=True)
class SessionTarget(Target):
    """A target whose connection string comes from the backend, not from an environment variable.
    Its connections are named after the session (DBDP-MCP#53), so pg_stat_activity shows which tool session a
    connection belongs to: mcp:<purpose>[:<role>]:<session id>, e.g. mcp:incident:ts_..., mcp:query_check:measure:ts_...
    (the agent's "tools" connection has no role part)."""
    conninfo: str = dataclasses.field(default="", repr=False)
    purpose: str = ""
    session_id: str = ""

    def dsn(self):
        return self.conninfo

    def application_name(self, role):
        if not self.session_id:
            return super().application_name(role)
        parts = ["mcp", self.purpose] + ([] if role == "tools" else [role]) + [self.session_id]
        # Backend values: keep the name plain ASCII and within PostgreSQL's 63 bytes (longest real one: 59).
        return _NAME_UNSAFE.sub("_", ":".join(parts))[:63]


class BackendClient:
    def __init__(self, base_url, service_key, timeout_seconds=5.0, transport=None):
        self._http = httpx.Client(base_url=base_url.rstrip("/"), timeout=timeout_seconds, transport=transport,
                                  headers={"X-Service-Key": service_key})

    def introspect(self, token):
        """The backend's answer ({"active": false} or the session); raises BackendUnavailable."""
        for attempt in (1, 2):  # one retry: a pooled connection the backend already closed fails once
            try:
                response = self._http.post(INTROSPECT_PATH, json={"token": token})
                break
            except httpx.TransportError as exc:
                if attempt == 2:
                    raise BackendUnavailable(f"backend unreachable: {type(exc).__name__}") from None
        if response.status_code != 200:
            raise BackendUnavailable(f"introspect answered HTTP {response.status_code}")
        return response.json()

    def history(self, scope, body):
        """(HTTP status, JSON body or None) of a history call (scope "query" | "table"); raises BackendUnavailable.
        The body carries the session token: the backend answers only for that session's target and SQL."""
        try:
            response = self._http.post(HISTORY_PATH + scope, json=body)
        except httpx.TransportError as exc:
            raise BackendUnavailable(f"backend unreachable: {type(exc).__name__}") from None
        try:
            return response.status_code, response.json()
        except ValueError:
            return response.status_code, None

    def close(self):
        self._http.close()


_PARSE_ERRORS = (TypeError, ValueError, OSError, RuntimeError)  # malformed values: close the tool, not the session


def _metrics_of(metrics, allowed_urls):
    """(Target fields for query_metrics, problem) from target.metrics; ({}, None) when not given.
    allowed_urls: Prometheus base URLs this server may query (Settings.metrics_urls)."""
    if not isinstance(metrics, dict) or metrics.get("prometheusUrl") in (None, ""):
        return {}, None
    url = metrics["prometheusUrl"]
    if not isinstance(url, str):
        return {}, "metrics.prometheusUrl must be a string"
    url = url.rstrip("/")
    try:
        parsed = urlparse(url)
        parsed.port  # raises ValueError on a malformed port
    except ValueError:
        return {}, "metrics.prometheusUrl is not a valid URL"
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return {}, "metrics.prometheusUrl must be an http(s) URL"
    if url not in allowed_urls:
        return {}, "metrics.prometheusUrl is not in DBDP_MCP_METRICS_URLS"
    selectors = {}
    for key, field in (("pgSelector", "pg_selector"), ("nodeSelector", "node_selector")):
        value = metrics.get(key)
        if value in (None, ""):
            value = ""
        elif not isinstance(value, str) or not _SELECTOR.match(value):
            return {}, f"metrics.{key} must be label matchers like instance=\"db1:9187\""
        selectors[field] = value
    scrape = metrics.get("scrapeSeconds")
    if scrape is None:
        scrape = 15
    if isinstance(scrape, bool) or not isinstance(scrape, int) or scrape <= 0:
        return {}, "metrics.scrapeSeconds must be a positive integer"
    return {"prometheus_url": url, "scrape_seconds": scrape, **selectors}, None


def _logs_of(logs, roots):
    """(Target fields for read_log, problem) from target.logs; ({}, None) when not given.
    roots: resolved directories read_log may use (Settings.log_roots)."""
    if not isinstance(logs, dict) or logs.get("dir") in (None, ""):
        return {}, None
    folder, glob = logs["dir"], logs.get("glob")
    if glob in (None, ""):
        glob = "*.log"
    if not isinstance(folder, str) or not isinstance(glob, str) or "\x00" in folder or "\x00" in glob:
        return {}, "logs.dir and logs.glob must be text"
    path = Path(folder)
    if not path.is_absolute() or ".." in path.parts:
        return {}, "logs.dir must be an absolute path"
    if "/" in glob or ".." in glob:
        return {}, "logs.glob is a file name pattern inside logs.dir"
    try:
        resolved = path.resolve()
    except _PARSE_ERRORS:
        return {}, "logs.dir cannot be resolved"
    if not any(resolved == root or root in resolved.parents for root in roots):
        return {}, "logs.dir is not under DBDP_MCP_LOG_ROOTS"
    return {"log_dir": folder, "log_glob": glob}, None


def _optional(name, parse, *args):
    """parse(*args), with any parsing error of a malformed value turned into that field's problem."""
    try:
        return parse(*args)
    except _PARSE_ERRORS as exc:  # the type only: the value may be anything the backend sent
        return {}, f"{name} could not be read ({type(exc).__name__})"


def target_of(info, log_roots=(), metrics_urls=()):
    """SessionTarget from the introspect answer's target; raises InvalidBackendSession (the connection only).
    The optional sources never fail the session: a malformed one closes its tool (query_metrics, read_log)."""
    t = info.get("target") or {}
    environment = t.get("environment")
    if environment not in ENVIRONMENTS:
        raise InvalidBackendSession(f"target environment must be one of {ENVIRONMENTS}")
    allow = t.get("allowExplainAnalyze") is True
    if allow and environment == "production":
        raise InvalidBackendSession("EXPLAIN ANALYZE cannot be allowed on a production target")
    params = {"host": t.get("host"), "port": t.get("port"), "dbname": t.get("database"), "user": t.get("username"),
              "password": t.get("password")}
    if t.get("sslMode"):
        params["sslmode"] = t["sslMode"]
    if not all(params[k] for k in ("host", "port", "dbname", "user")):
        raise InvalidBackendSession("target connection is incomplete")
    metrics, metrics_problem = _optional("metrics", _metrics_of, t.get("metrics"), metrics_urls)
    logs, logs_problem = _optional("logs", _logs_of, t.get("logs"), log_roots)
    for problem in (metrics_problem, logs_problem):
        if problem:  # names the field only: no URL, path or other value in the log line
            log.warning("session %s: %s; that tool stays closed", info.get("sessionId"), problem)
    return SessionTarget(str(t.get("targetId") or "backend"), "", environment, allow,
                         conninfo=make_conninfo(**params), purpose=str(info.get("purpose") or ""),
                         session_id=str(info.get("sessionId") or ""), **metrics, **logs)


def check_of(info):
    """The Query check context input from the introspect answer (the backend uses camelCase)."""
    check = info.get("check")
    if not check:
        return None
    return {"sql": check.get("sql"), "parameters": check.get("parameters") or {},
            "latency_target_ms": check.get("latencyTargetMs")}


def expiry_of(info):
    value = info.get("expiresAt")
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value, tz=timezone.utc)
    return datetime.fromisoformat(str(value).replace("Z", "+00:00"))


class BackendSessions:
    """Resolves bearer tokens to tool sessions through the backend, opening the target on first use."""

    def __init__(self, client, store, build_tools, recheck_seconds=30.0, log_roots=(), metrics_urls=()):
        """build_tools(purpose, target, session_id, check, allowed) -> an unopened tool set.
        log_roots: directories read_log may use for backend targets (empty = read_log never offered).
        metrics_urls: Prometheus base URLs query_metrics may use (empty = query_metrics never offered)."""
        self.client = client
        self.log_roots = tuple(Path(r).resolve() for r in log_roots)
        self.metrics_urls = tuple(u.rstrip("/") for u in metrics_urls)
        self.store = store
        self.build_tools = build_tools
        self.recheck_seconds = recheck_seconds
        self._locks = {}
        self._guard = threading.Lock()

    def _lock(self, token):
        with self._guard:
            return self._locks.setdefault(token, threading.Lock())

    def resolve(self, token):
        """The live session of a token, or None. Raises BackendUnavailable, InvalidBackendSession,
        query_check.input.sql.InvalidInput (bad check) and TargetUnreachable (cannot open the target)."""
        session = self.store.by_token(token)
        if session is not None:
            if session.origin == "backend" and time.monotonic() - session.checked_at >= self.recheck_seconds:
                info = self.client.introspect(token)
                if not info.get("active") or info.get("sessionId") != session.session_id:
                    log.info("session %s ended by the backend; closing it", session.session_id)
                    self.store.close(session.session_id)
                    return None
                session.checked_at = time.monotonic()
            return session
        try:
            with self._lock(token):
                return self.store.by_token(token) or self._open(token)  # another request may have opened it
        finally:
            with self._guard:
                self._locks.pop(token, None)

    def reconcile(self, stop=None):
        """One pass of the background sweep (DBDP-MCP#45): asks the backend about each backend session not checked
        for recheck_seconds and closes the ended ones, so a finished check gives its target connection back without
        waiting for its expiry or for another request with its token. Returns how many it closed.
        A session the backend does not answer for is kept and asked again next pass (expiry still closes it); the
        other sessions are still asked. A call running in a closed session is not cancelled: its connection is
        closed when it returns (SessionStore.close with cancel=False). Once `stop` is set (the app shutting down), no
        further session is asked."""
        closed = 0
        for session in self.store.live("backend"):
            if stop is not None and stop.is_set():
                break
            if time.monotonic() - session.checked_at < self.recheck_seconds or not session.token:
                continue
            try:
                info = self.client.introspect(session.token)
            except BackendUnavailable:
                continue
            if not info.get("active") or info.get("sessionId") != session.session_id:
                if self.store.close(session.session_id, cancel=False):
                    log.info("session %s closed by sweep: ended by the backend", session.session_id)
                    closed += 1
            else:
                session.checked_at = time.monotonic()
        return closed

    def _open(self, token):
        info = self.client.introspect(token)
        if not info.get("active"):
            return None
        target = target_of(info, self.log_roots, self.metrics_urls)
        tools = self.build_tools(info.get("purpose"), target, info["sessionId"], check_of(info), info.get("tools"))
        if info.get("purpose") == "query_check":
            # The backend's history tools (DBDP-MCP#39) after the agent's four. Never for incident sessions: the
            # Monitoring agent offers tools/list to its model as it is.
            from dbdp_mcp.tools.history import WithHistory
            tools = WithHistory(tools, self.client, token, info.get("tools"))
        tools.open()
        session, _ = self.store.add(session_id=info["sessionId"], purpose=info.get("purpose"), target=target,
                                    tools=tools, max_calls=int(info.get("maxCalls") or 60),
                                    expires_at=expiry_of(info), token=token, origin="backend")
        log.info("session %s opened from the backend: purpose=%s target=%s (%s)", session.session_id,
                 session.purpose, target.target_id, target.environment)
        return session
