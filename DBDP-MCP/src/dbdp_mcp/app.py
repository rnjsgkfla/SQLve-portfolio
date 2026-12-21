"""HTTP server: tool sessions (/v1/sessions), MCP (/mcp) and /health.

Sessions normally come from the backend: the agent sends the backend's token, this server checks it with the
backend's introspect API and gets the target's connection (backend.py). The /v1/sessions endpoints below issue local
sessions for development and tests (DBDP_MCP_SERVICE_KEY + DBDP_MCP_TARGETS).

  POST   /v1/sessions        issue a local tool session (X-Service-Key)  -> 201 {session_id, token, mcp_url, ...}
  GET    /v1/sessions/{id}   session state (X-Service-Key)
  DELETE /v1/sessions/{id}   end the session, close its target connection (X-Service-Key) -> 204
  POST   /mcp                MCP JSON-RPC (Authorization: Bearer <token>)
  DELETE /mcp                end one MCP connection (Mcp-Session-Id) -> 204
  GET    /mcp                405: the server sends no stream
  GET    /health             the process only (no target check)

Run: `uvicorn dbdp_mcp.app:app --port 8000` with DBDP_MCP_BACKEND_URL and DBDP_MCP_BACKEND_KEY (backend sessions)
and/or DBDP_MCP_SERVICE_KEY and DBDP_MCP_TARGETS (local sessions) set.
"""
import hmac
import json
import logging
import os
import threading
from contextlib import asynccontextmanager
from typing import Any, Literal, Optional

from fastapi import FastAPI, Header, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from monitoring_agent.tools.postgres import TargetUnreachable
from pydantic import BaseModel, ConfigDict, Field
from query_check.input.sql import InvalidInput

from dbdp_mcp import __version__, protocol
from dbdp_mcp.backend import BackendClient, BackendSessions, BackendUnavailable, InvalidBackendSession
from dbdp_mcp.config import DEFAULT_MAX_CALLS, DEFAULT_TTL_SECONDS, MAX_MAX_CALLS, MAX_TTL_SECONDS, Settings
from dbdp_mcp.sessions import SessionStore, new_session_id
from dbdp_mcp.tools.monitoring import MonitoringTools
from dbdp_mcp.tools.query_check import QueryCheckTools
from dbdp_mcp.tools.rewrite import RewriteCheck, RewriteSessionTools, RewriteTools

log = logging.getLogger("dbdp_mcp")
SHUTDOWN_WAIT_SECONDS = 15  # longest introspect (two 5 s timeouts) and a margin


class Check(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sql: str
    parameters: dict[str, Any] = Field(default_factory=dict)
    latency_target_ms: Optional[int] = Field(default=None, gt=0)


class SessionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    purpose: Literal["incident", "query_check", "rewrite"]
    target_id: str
    check: Optional[Check] = None          # required for query_check, not allowed for incident
    comparison: Optional[RewriteCheck] = None
    tools: Optional[list[str]] = None      # narrows the purpose's tools
    ttl_seconds: int = Field(default=DEFAULT_TTL_SECONDS, ge=1, le=MAX_TTL_SECONDS)
    max_calls: int = Field(default=DEFAULT_MAX_CALLS, ge=1, le=MAX_MAX_CALLS)
    agent: Optional[str] = None            # recorded only (monitoring | query_check)
    diagnosis_id: Optional[str] = None     # recorded only


class ApiError(Exception):
    def __init__(self, status, code, message):
        self.status, self.code, self.message = status, code, message


def default_tools(settings):
    def build(purpose, target, session_id, check=None, allowed=None):
        """An unopened tool set for a session; raises InvalidInput (bad check) or InvalidBackendSession."""
        audit_path = settings.data_dir / "audit" / f"{session_id}.jsonl"
        if purpose == "query_check":
            if not check:
                raise InvalidBackendSession("a query_check session needs check {sql, parameters}")
            return QueryCheckTools(target, audit_path, check, allowed=allowed)
        if purpose == "incident":
            return MonitoringTools(target, audit_path, allowed=allowed)
        if purpose == "rewrite":
            # Backend sessions only (DBDP-MCP#29): the original SQL and bindings come from the backend's check.
            # Local rewrite sessions keep their single-comparison binding (RewriteTools, POST /v1/sessions).
            if not check:
                raise InvalidBackendSession("a rewrite session needs check {sql, parameters}")
            try:
                return RewriteSessionTools(target, audit_path, check, allowed=allowed)
            except ValueError:
                raise InvalidBackendSession("the rewrite session's SQL is not one SELECT with matching bindings")
        raise InvalidBackendSession(f"unknown purpose {purpose!r}")
    return build


def _bearer(authorization):
    if authorization and authorization[:7].lower() == "bearer ":
        return authorization[7:].strip()
    return None


def _json(body, status=200, headers=None):
    return Response(protocol.dumps(body), status_code=status, media_type="application/json", headers=headers)


def create_app(settings=None, *, store=None, tool_factory=None, backend_client=None):
    settings = settings or Settings.from_env()
    store = store or SessionStore()
    build_tools = tool_factory or default_tools(settings)
    backend = None
    if settings.backend_url or backend_client is not None:
        client = backend_client or BackendClient(settings.backend_url, settings.backend_key)
        backend = BackendSessions(client, store, build_tools, settings.recheck_seconds, settings.log_roots,
                                  settings.metrics_urls)

    def every(stop, work, what):
        """Background sweep (DBDP-MCP#45), one thread per job: expiry needs no I/O and must not wait for the
        backend's introspect timeouts, so it runs apart from the recheck. Together they give a check's target
        connection back within about recheck_seconds + sweep_seconds of the check finishing."""
        while not stop.wait(settings.sweep_seconds):
            try:
                work()
            except Exception:  # noqa: BLE001  the sweep must keep running
                log.exception("%s failed", what)

    @asynccontextmanager
    async def lifespan(app):
        stop = threading.Event()
        jobs = [("session-expiry", store.sweep)]           # expired sessions
        if backend is not None:
            jobs.append(("session-recheck", lambda: backend.reconcile(stop)))  # sessions the backend has ended
        sweepers = []
        if settings.sweep_seconds > 0:
            sweepers = [threading.Thread(target=every, args=(stop, work, name), name=name, daemon=True)
                        for name, work in jobs]
            for sweeper in sweepers:
                sweeper.start()
        yield
        stop.set()
        # The recheck stops before its next session; an introspect already sent may take two timeouts (one retry),
        # so wait that long before closing the HTTP client under it.
        for sweeper in sweepers:
            await run_in_threadpool(sweeper.join, SHUTDOWN_WAIT_SECONDS)
        await run_in_threadpool(store.close_all)
        if backend is not None:
            if any(sweeper.is_alive() for sweeper in sweepers):
                log.warning("session recheck still running at shutdown; leaving the backend client to the exit")
            else:
                backend.client.close()

    app = FastAPI(title="DBDP MCP tool server", version=__version__, lifespan=lifespan)
    app.state.store = store
    app.state.backend = backend

    @app.exception_handler(ApiError)
    async def _api_error(request, exc):
        return JSONResponse({"error": {"code": exc.code, "message": exc.message}}, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def _invalid(request, exc):
        problems = "; ".join(f"{'.'.join(str(p) for p in e['loc'][1:])}: {e['msg']}" for e in exc.errors())
        return JSONResponse({"error": {"code": "invalid_request", "message": problems}}, status_code=400)

    def service(x_service_key):
        if not settings.service_key:
            raise ApiError(503, "local_sessions_off", "this server takes sessions from the backend only")
        if not x_service_key or not hmac.compare_digest(x_service_key, settings.service_key):
            raise ApiError(401, "unauthorized", "missing or wrong X-Service-Key")

    # ---- tool sessions ---------------------------------------------------------------------------------
    @app.post("/v1/sessions", status_code=201)
    async def create_session(body: SessionRequest, x_service_key: Optional[str] = Header(default=None)):
        service(x_service_key)
        target = settings.targets.get(body.target_id)
        if target is None:
            raise ApiError(404, "unknown_target", f"target {body.target_id!r} is not registered; "
                                                  f"registered: {', '.join(settings.targets) or 'none'}")
        if body.purpose == "query_check" and body.check is None:
            raise ApiError(400, "invalid_request", "a query_check session needs check {sql, parameters}")
        if body.purpose != "query_check" and body.check is not None:
            raise ApiError(400, "invalid_request", "check is only for query_check sessions")
        if (body.purpose == "rewrite") != (body.comparison is not None):
            raise ApiError(400, "invalid_request", "comparison is required only for rewrite sessions")
        session_id = new_session_id()
        if body.purpose == "rewrite":
            if target.environment != "staging" or target.target_id not in settings.rewrite_targets:
                raise ApiError(403, "comparison_not_allowed", "comparison is disabled for this target")
            try:
                tools = RewriteTools(target, body.comparison)
            except ValueError:
                raise ApiError(400, "invalid_comparison", "invalid comparison SQL or bindings") from None
        else:
            try:
                tools = build_tools(body.purpose, target, session_id,
                                    body.check.model_dump() if body.check else None, body.tools)
            except InvalidInput as exc:
                raise ApiError(400, "invalid_check", str(exc))
        if body.tools is not None:
            unknown = sorted(set(body.tools) - {d["function"]["name"] for d in tools.definitions})
            if unknown:
                raise ApiError(400, "invalid_request", f"tools not offered for this purpose and target: "
                                                       f"{', '.join(unknown)}")
        try:
            await run_in_threadpool(tools.open)
        except TargetUnreachable as exc:
            raise ApiError(503, "target_unreachable", str(exc))
        session, token = store.add(session_id=session_id, purpose=body.purpose, target=target, tools=tools,
                                   ttl_seconds=body.ttl_seconds, max_calls=body.max_calls)
        log.info("session %s issued: purpose=%s target=%s agent=%s diagnosis=%s", session_id, body.purpose,
                 target.target_id, body.agent, body.diagnosis_id)
        view = session.view()
        return {"session_id": session_id, "token": token, "mcp_url": settings.public_url,
                "expires_at": view["expires_at"], "tools": view["tools"],
                "target": {"target_id": target.target_id, "environment": target.environment,
                           "allow_explain_analyze": target.allow_explain_analyze}}

    @app.get("/v1/sessions/{session_id}")
    def get_session(session_id: str, x_service_key: Optional[str] = Header(default=None)):
        service(x_service_key)
        session = store.get(session_id)
        if session is None:
            raise ApiError(404, "unknown_session", f"no session {session_id}")
        return session.view()

    @app.delete("/v1/sessions/{session_id}", status_code=204)
    def delete_session(session_id: str, x_service_key: Optional[str] = Header(default=None)):
        service(x_service_key)
        if not store.close(session_id):
            raise ApiError(404, "unknown_session", f"no session {session_id}")
        return Response(status_code=204)

    # ---- MCP -------------------------------------------------------------------------------------------
    async def authenticate(authorization):
        """(session, None) or (None, error response): 401 for an unknown/ended token, 503 when the backend or the
        target cannot be reached, 400 when the backend's session cannot be served."""
        token = _bearer(authorization)
        if not token:
            return None, Response(status_code=401, headers={"WWW-Authenticate": "Bearer"})
        try:
            session = store.by_token(token) if backend is None else await run_in_threadpool(backend.resolve, token)
        except (BackendUnavailable, TargetUnreachable) as exc:
            log.warning("session not available: %s", exc)
            return None, JSONResponse({"error": {"code": "unavailable", "message": str(exc)}}, status_code=503)
        except (InvalidBackendSession, InvalidInput) as exc:
            return None, JSONResponse({"error": {"code": "invalid_session", "message": str(exc)}}, status_code=400)
        if session is None:
            return None, Response(status_code=401, headers={"WWW-Authenticate": "Bearer"})
        return session, None

    @app.get("/mcp")
    def mcp_stream():
        return Response(status_code=405, headers={"Allow": "POST, DELETE"})

    @app.delete("/mcp")
    async def mcp_close(authorization: Optional[str] = Header(default=None),
                        mcp_session_id: Optional[str] = Header(default=None)):
        session, error = await authenticate(authorization)
        if error is not None:
            return error
        if not mcp_session_id or store.connection(mcp_session_id, session) is None:
            return Response(status_code=404)
        store.disconnect(mcp_session_id)
        return Response(status_code=204)

    @app.post("/mcp")
    async def mcp(request: Request):
        session, error = await authenticate(request.headers.get("authorization"))
        if error is not None:
            return error
        accept = request.headers.get("accept", "")
        if accept and "application/json" not in accept and "*/*" not in accept:
            return Response(status_code=406)
        try:
            message = json.loads(await request.body())
        except (ValueError, UnicodeDecodeError):
            return _json(protocol.error(None, protocol.PARSE_ERROR, "parse error"), 400)
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            # 2025-06-18 has no JSON-RPC batches.
            return _json(protocol.error(None, protocol.INVALID_REQUEST, "one JSON-RPC 2.0 message per request"), 400)
        method, message_id = message.get("method"), message.get("id")
        if method is None:
            return Response(status_code=202)  # a client response; this server sends no requests
        params = message.get("params") or {}

        if method == "initialize":
            if "id" not in message:
                return _json(protocol.error(None, protocol.INVALID_REQUEST, "initialize is a request"), 400)
            version = protocol.negotiate(params.get("protocolVersion") if isinstance(params, dict) else None)
            connection = store.connect(session, version)
            meta = {"purpose": session.purpose}
            if getattr(session.tools, "check_digest", None):
                meta["check_digest"] = session.tools.check_digest
            return _json(protocol.response(message_id, protocol.initialize_result(version, meta)),
                         headers={"Mcp-Session-Id": connection.connection_id})

        connection_id = request.headers.get("mcp-session-id")
        if not connection_id:
            return _json(protocol.error(message_id, protocol.INVALID_REQUEST,
                                        "Mcp-Session-Id header is required after initialize"), 400)
        connection = store.connection(connection_id, session)
        if connection is None:
            return Response(status_code=404)  # the client starts again with initialize
        version = request.headers.get("mcp-protocol-version")
        if version and version not in protocol.SUPPORTED_VERSIONS:
            return _json(protocol.error(message_id, protocol.INVALID_REQUEST,
                                        f"unsupported MCP-Protocol-Version {version}"), 400)

        if "id" not in message:  # notifications
            if method == "notifications/initialized":
                connection.initialized = True
            return Response(status_code=202)
        if method == "ping":
            return _json(protocol.response(message_id, {}))
        if method == "tools/list":
            return _json(protocol.response(message_id, {"tools": [protocol.tool_definition(d)
                                                                  for d in session.tools.definitions]}))
        if method == "tools/call":
            if not isinstance(params, dict):
                return _json(protocol.error(message_id, protocol.INVALID_PARAMS, "params must be an object"))
            name, args = params.get("name"), params.get("arguments")
            if name not in session.tool_names:
                return _json(protocol.error(message_id, protocol.INVALID_PARAMS,
                                            f"unknown tool {name!r}; available: {', '.join(session.tool_names)}"))
            if args is None:
                args = {}
            if not isinstance(args, dict):
                return _json(protocol.error(message_id, protocol.INVALID_PARAMS, "arguments must be an object"))
            try:
                result, meta = await run_in_threadpool(store.run, session, name, args)
            except Exception:
                log.exception("tool %s failed in session %s", name, session.session_id)
                return _json(protocol.error(message_id, protocol.INTERNAL_ERROR, "internal error in the tool server"))
            return _json(protocol.response(message_id, protocol.call_result(result, meta)))
        return _json(protocol.error(message_id, protocol.METHOD_NOT_FOUND, f"method {method!r} is not supported"))

    @app.get("/health")
    def health():
        return {"status": "ok", "version": __version__}

    return app


def __getattr__(name):  # `uvicorn dbdp_mcp.app:app` builds the app from the environment on first access
    if name == "app":
        # Our loggers (dbdp_mcp.*) to stdout; uvicorn configures only its own. Lines carry ids, never SQL or secrets.
        logging.basicConfig(level=os.environ.get("DBDP_MCP_LOG_LEVEL", "INFO"),
                            format="%(asctime)s %(levelname)s %(name)s %(message)s")
        return create_app()
    raise AttributeError(name)
