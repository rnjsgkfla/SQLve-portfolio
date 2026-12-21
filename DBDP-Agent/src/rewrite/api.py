"""Standalone server: uvicorn rewrite.api:app --port 8001.

The router can also be mounted in a future common API composition root.
"""
import copy
import hmac
from contextlib import asynccontextmanager

import httpx
from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException

from rewrite.config import Settings
from rewrite.core.models import RewriteRequest, RewriteResult, UpstreamReport
from rewrite.input.handoff import MonitoringHandoff
from rewrite.runner import create_session
from rewrite.tools.clients import Transport
from rewrite.tools.mcp_session import McpSessionTools
from rewrite.tools.sql import RewriteInputError


def create_router(session, api_key, *, mcp_client_factory=None):
    if not api_key:
        raise ValueError("rewrite API key must not be empty")
    router = APIRouter()

    def authenticate(x_api_key: str | None = Header(default=None)):
        if not x_api_key or not hmac.compare_digest(x_api_key, api_key):
            raise HTTPException(401, "missing or wrong X-API-Key")

    @router.post("/v1/rewrites", response_model=RewriteResult, dependencies=[Depends(authenticate)])
    def rewrite(request: MonitoringHandoff | RewriteRequest | UpstreamReport,
                x_tool_session: str | None = Header(default=None)):
        # A backend-issued rewrite session (DBDP-MCP#29) serves this request's context and comparison only.
        scoped, tools = session, None
        if x_tool_session and session.settings.mcp_url:
            tools = McpSessionTools(session.settings, x_tool_session, session.tools, client_factory=mcp_client_factory)
            scoped = copy.copy(session)
            scoped.tools = tools
        try:
            return scoped.run(request)
        except RewriteInputError as exc:
            raise HTTPException(422, {"code": "invalid_sql_or_parameters", "message": str(exc)}) from exc
        finally:
            if tools is not None:
                tools.close()

    return router


def create_app(settings=None, *, session=None):
    settings = settings or Settings.from_env()
    client = None
    if session is None:
        client = httpx.Client(timeout=settings.timeout_seconds, follow_redirects=False)
        session = create_session(settings, Transport(client))

    @asynccontextmanager
    async def lifespan(app):
        yield
        if client:
            client.close()

    app = FastAPI(title="DBDP Rewrite Agent", version="0.1.0", lifespan=lifespan)
    app.include_router(create_router(session, settings.api_key))

    @app.get("/v1/health")
    def health():
        return {"status": "ok"}

    return app


def __getattr__(name):
    if name == "app":
        global app
        app = create_app()
        return app
    raise AttributeError(name)
