"""Tool sessions and MCP connections.

A tool session is one agent run on one target database: its purpose decides the tools, a Query check session also
carries the SQL under check. Callers get an opaque bearer token; the server looks sessions up by its SHA-256.
A backend session also keeps the backend's token in memory so the background sweep can ask the backend whether
it has ended (DBDP-MCP#45); it is never logged or returned.
Sessions come from the backend (origin "backend": the token is checked with the backend's introspect API, which also
gives the target's connection, and checked again every few seconds) or, for local development, from this server's
own POST /v1/sessions (origin "local").
An MCP connection (Mcp-Session-Id, from initialize) belongs to one tool session; ending the connection (DELETE /mcp)
keeps the tool session, ending the tool session (DELETE /v1/sessions/{id}, expiry) ends its connections and closes
the target connection.

Calls of one session run one at a time (the target connection is not shared between threads).
Limitation: a running staging measurement (EXPLAIN ANALYZE on its own connection inside LocalProvider) is not
cancelled when its session ends; it stops at its own statement timeout.
"""
import hashlib
import logging
import secrets
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

PURPOSES = ("incident", "query_check", "rewrite")
log = logging.getLogger("dbdp_mcp.calls")
sweep_log = logging.getLogger("dbdp_mcp")


def new_session_id():
    return "ts_" + uuid.uuid4().hex


def _hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


def _close_tools(session):
    """Closes the session's target connection after the running call, if any, returns."""
    with session.lock:
        session.tools.close()


@dataclass
class ToolSession:
    session_id: str
    purpose: str
    target: object          # monitoring_agent.config.Target
    tools: object           # MonitoringTools | QueryCheckTools
    expires_at: datetime
    max_calls: int
    calls: int = 0
    closed: bool = False
    origin: str = "local"       # "backend" (introspect) | "local" (POST /v1/sessions)
    checked_at: float = 0.0     # time.monotonic() of the last introspect (backend sessions)
    # The backend's token, kept for backend sessions only so the background sweep can ask the backend whether the
    # session has ended (DBDP-MCP#45). Never logged or returned (repr=False, not in view()).
    token: str = field(default="", repr=False)
    lock: threading.Lock = field(default_factory=threading.Lock)

    @property
    def tool_names(self):
        return [d["function"]["name"] for d in self.tools.definitions]

    def expired(self, now=None):
        return (now or datetime.now(timezone.utc)) >= self.expires_at

    def view(self):
        return {"session_id": self.session_id, "purpose": self.purpose, "target_id": self.target.target_id,
                "expires_at": self.expires_at.isoformat(timespec="seconds").replace("+00:00", "Z"),
                "calls": self.calls, "max_calls": self.max_calls, "tools": self.tool_names,
                "state": "closed" if self.closed else ("expired" if self.expired() else "active")}


@dataclass
class McpConnection:
    connection_id: str
    session_id: str
    protocol_version: str
    initialized: bool = False


class SessionStore:
    def __init__(self):
        self._sessions = {}      # session id -> ToolSession
        self._tokens = {}        # sha256(token) -> session id
        self._connections = {}   # Mcp-Session-Id -> McpConnection
        self._guard = threading.Lock()

    # ---- tool sessions -----------------------------------------------------------------------------
    def add(self, *, session_id, purpose, target, tools, max_calls, ttl_seconds=None, expires_at=None, token=None,
            origin="local"):
        """Registers an opened tool set; returns (ToolSession, token). A new token is made unless one is given
        (a backend session keeps the backend's token)."""
        token = token or secrets.token_urlsafe(32)
        if expires_at is None:
            expires_at = datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)
        session = ToolSession(session_id=session_id, purpose=purpose, target=target, tools=tools,
                              expires_at=expires_at, max_calls=max_calls, origin=origin, checked_at=time.monotonic(),
                              token=token if origin == "backend" else "")
        with self._guard:
            self._sessions[session.session_id] = session
            self._tokens[_hash(token)] = session.session_id
        return session, token

    def by_token(self, token):
        """The live session of a bearer token, or None (unknown, closed or expired)."""
        self.sweep()
        with self._guard:
            session_id = self._tokens.get(_hash(token)) if token else None
            session = self._sessions.get(session_id) if session_id else None
        return session if session and not session.closed else None

    def get(self, session_id):
        self.sweep()
        with self._guard:
            return self._sessions.get(session_id)

    def close(self, session_id, cancel=True):
        """Ends a tool session: its MCP connections, its token and its target connection. False when unknown.

        cancel=True stops a statement running in another thread now and waits for its call to return.
        cancel=False (the background sweep closing a session the backend ended) lets a running call finish: new
        calls are refused at once, and the target connection is closed on a separate thread once the running call
        returns, so the sweep does not wait for it."""
        with self._guard:
            session = self._sessions.pop(session_id, None)
            if session is None:
                return False
            self._tokens = {h: s for h, s in self._tokens.items() if s != session_id}
            self._connections = {c: m for c, m in self._connections.items() if m.session_id != session_id}
        session.closed = True
        if cancel:
            session.tools.cancel()
            _close_tools(session)
        else:
            threading.Thread(target=_close_tools, args=(session,), name="session-close", daemon=True).start()
        return True

    def sweep(self):
        """Closes expired sessions; returns how many. Runs on every lookup and from the background sweep (app.py)."""
        now = datetime.now(timezone.utc)
        with self._guard:
            expired = [s.session_id for s in self._sessions.values() if s.expired(now)]
        closed = 0
        for session_id in expired:
            if self.close(session_id):
                sweep_log.info("session %s closed by sweep: expired", session_id)
                closed += 1
        return closed

    def live(self, origin=None):
        """Open sessions (a snapshot), optionally of one origin."""
        with self._guard:
            return [s for s in self._sessions.values() if not s.closed and (origin is None or s.origin == origin)]

    def close_all(self):
        with self._guard:
            ids = list(self._sessions)
        for session_id in ids:
            self.close(session_id)

    # ---- MCP connections ---------------------------------------------------------------------------
    def connect(self, session, protocol_version):
        connection = McpConnection("mcp_" + uuid.uuid4().hex, session.session_id, protocol_version)
        with self._guard:
            self._connections[connection.connection_id] = connection
        return connection

    def connection(self, connection_id, session):
        """The MCP connection with this id belonging to this tool session, or None."""
        with self._guard:
            connection = self._connections.get(connection_id)
        return connection if connection and connection.session_id == session.session_id else None

    def disconnect(self, connection_id):
        with self._guard:
            return self._connections.pop(connection_id, None) is not None

    # ---- calls -------------------------------------------------------------------------------------
    def run(self, session, name, args):
        """Runs one tool call in the session (one at a time); returns (result, meta) with meta["call_id"].

        One log line per call with ids, tool, status and time only: no SQL, arguments or results. Pod logs are
        readable by the class account, and the SQL under check can carry parameter values. The full record (SQL
        text, decision, row count) is the audit log file of the session.
        """
        call_id = uuid.uuid4().hex
        started = time.monotonic()
        with session.lock:
            if session.closed:
                result, meta = {"status": "error", "error": "the tool session has ended"}, {}
            elif session.calls >= session.max_calls:
                result, meta = {"status": "error", "error": "tool call limit reached for this session"}, {}
            else:
                session.calls += 1
                result, meta = session.tools.call(name, args, call_id)
        log.info("call session=%s call=%s tool=%s status=%s ms=%d", session.session_id, call_id, name,
                 result.get("status") if isinstance(result, dict) else "?", round((time.monotonic() - started) * 1000))
        return result, {"call_id": call_id, **meta}

