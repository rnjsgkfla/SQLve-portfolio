"""HTTP API of the query check agent (docs/query-check.md).

Standalone:  uvicorn query_check.api.app:app --port 8002   (settings from QUERY_CHECK_* environment variables)
Or mount create_router(manager, api_key) in a common server (the rewrite agent on branch feat/8-rewrite-agent
offers the same).

Asynchronous like the monitoring agent (a check takes up to a minute): POST returns an id; the result is read with
GET, progress with SSE, and a running check can be cancelled. A finished check always carries a DBA report
(dba_report): status done when the check ran through, status failed with error when the database, the model or the
code failed (the report then holds what was really collected). rewrite_request is present only when the report
recommends a rewrite. Only a cancelled check has no report.
"""
import asyncio
import hmac
import json
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, FastAPI, Header
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import AwareDatetime, BaseModel, Field, field_validator

from monitoring_agent.core.llm import ResponsesModel
from query_check.api import mock
from query_check.runner import Cancelled, failure_result, latency_target, run_query_check
from query_check.config import Settings, model_config
from query_check.input.binding import check_digest
from query_check.input.sql import InvalidInput, inspect_input
from query_check.tools.local import LocalProvider
from query_check.tools.mcp import McpProvider
from monitoring_agent.api.tool_session import ToolSession, check_target_id, split_token, target_of
from monitoring_agent.tools.mcp import McpClient

TERMINAL = ("done", "failed", "cancelled")


class Options(BaseModel):
    max_turns: int = Field(default=10, ge=1, le=20)
    language: Literal["ko", "en"] = "ko"
    # false: the history tools are not offered even when the tool session has them (#78, to measure their effect).
    history_tools: bool = True


class BackendMeasurement(BaseModel):
    """The backend's own EXPLAIN ANALYZE of the same SQL (its PLAN_MEASURED step). Shown as the report's execution
    time so the analysis screen and the report show one number; the cost grade still comes from the agent's own
    measurement (core/report.py apply_backend_measurement). Left out when the backend's measurement was skipped."""
    execution_ms: float = Field(gt=0, le=86_400_000)
    measured_at: Optional[AwareDatetime] = None


def backend_plans_time(plans):
    """Keep only the measured execution time of the backend's plans (DBDP-Server ai-contract.md 0-3, #120):
    {"measured": {"summary": {"executionTimeMs": ms}}}, or None. The plan trees are dropped: the judgement stays on
    the plans the agent takes through MCP, and this time is read for the shown time only, when backend_measurement is
    absent. A missing or unusable time (not a number, not above 0, too large) is ignored like no plans at all, so a
    value shown on the screen never rejects the check."""
    measured = plans.get("measured") if isinstance(plans, dict) else None
    summary = measured.get("summary") if isinstance(measured, dict) else None
    ms = summary.get("executionTimeMs") if isinstance(summary, dict) else None
    if isinstance(ms, bool) or not isinstance(ms, (int, float)) or not 0 < ms <= 86_400_000:
        return None
    return {"measured": {"summary": {"executionTimeMs": float(ms)}}}


class QueryCheckRequest(BaseModel):
    target_id: str
    sql: str = Field(max_length=20000)
    intent: str = Field(min_length=1, max_length=4000)
    parameters: dict[str, Any] = Field(default_factory=dict)
    latency_target_ms: Optional[int] = Field(default=None, gt=0, le=3_600_000)  # else QUERY_CHECK_LATENCY_TARGET_MS
    options: Options = Options()
    client_ref: Optional[str] = None
    tool_session: Optional[ToolSession] = None   # tools through the MCP tool server (monitoring_agent/api/tool_session.py)
    backend_measurement: Optional[BackendMeasurement] = None  # the execution time the report shows (issue #57)
    plans: Optional[dict[str, Any]] = None  # the backend's plans: only their measured time is kept (backend_plans_time)

    @field_validator("plans", mode="before")
    @classmethod
    def _plans_time(cls, plans):
        return backend_plans_time(plans)


class ApiError(Exception):
    def __init__(self, status, code, message):
        self.status, self.code, self.message = status, code, message


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class Job:
    def __init__(self, request):
        self.id = "qc_" + uuid.uuid4().hex
        self.request, self.token = split_token(request)  # the token stays in memory only
        self.status = "queued"
        self.created_at, self.started_at, self.finished_at = _now(), None, None
        self.progress = {"turn": 0, "max_turns": request["options"]["max_turns"]}
        self.result = self.error = None
        self.events = []
        self.cancel = threading.Event()
        self.lock = threading.Lock()

    def emit(self, event, data):
        with self.lock:
            if event == "progress":
                self.progress = data
            self.events.append((event, data))

    def view(self):
        body = {"id": self.id, "client_ref": self.request.get("client_ref"), "target_id": self.request["target_id"],
                "status": self.status, "created_at": self.created_at, "started_at": self.started_at,
                "finished_at": self.finished_at, "progress": self.progress, "error": self.error}
        if self.result:
            body["usage"] = self.result["usage"]
            if self.status in ("done", "failed"):
                body.update(dba_report=self.result["dba_report"], rewrite_request=self.result["rewrite_request"])
        return body


class JobManager:
    """Checks run in a thread pool. Several checks may run on one target at once (they only read, except the
    one EXPLAIN ANALYZE run on staging targets); QUERY_CHECK_MAX_CONCURRENT bounds the total."""

    def __init__(self, settings, model=None, provider_factory=None):
        self.settings = settings
        self.jobs = {}
        self.lock = threading.Lock()
        self.pool = ThreadPoolExecutor(max_workers=settings.max_concurrent)
        self.model = model or (None if settings.mock else ResponsesModel(model_config()))
        self.provider_factory = provider_factory or (
            lambda target, job_id: LocalProvider(target, settings.data_dir / "audit" / f"{job_id}.jsonl",
                                                 measure_timeout_ms=settings.measure_timeout_ms))

    def submit(self, request):
        if request.get("tool_session"):
            # The tool server holds the target; the backend bound this request's sql and parameters to the session.
            problem = check_target_id(request)
            if problem:
                raise ApiError(400, "invalid_request", problem)
        elif request["target_id"] not in self.settings.targets:
            raise ApiError(404, "unknown_target", f"target {request['target_id']!r} is not registered")
        try:
            inspect_input(request["sql"], request["parameters"])  # reject unusable input now
        except InvalidInput as exc:
            raise ApiError(400, "invalid_request", str(exc)) from exc
        job = Job(request)
        with self.lock:
            self.jobs[job.id] = job
        self.pool.submit(self._run, job)
        return job

    def get(self, check_id):
        job = self.jobs.get(check_id)
        if job is None:
            raise ApiError(404, "not_found", f"query check {check_id} not found")
        return job

    def cancel(self, check_id):
        """"cancelled" for a queued check; "cancelling" for a running one, which stops at its next step (the current
        database or model call is not interrupted)."""
        job = self.get(check_id)
        with self.lock:  # same lock as the start, so a queued job never starts after this
            if job.status in TERMINAL:
                raise ApiError(409, "already_finished", f"query check {check_id} is already {job.status}")
            job.cancel.set()
            queued = job.status == "queued"
        if queued:
            self._finish(job, "cancelled")
            return "cancelled"
        return "cancelling"

    def _run(self, job):
        with self.lock:
            if job.status != "queued" or job.cancel.is_set():
                return
            job.status, job.started_at = "running", _now()
            job.emit("status", {"status": "running"})
        session = job.request.get("tool_session")
        target = target_of(session) if session else self.settings.targets[job.request["target_id"]]
        try:
            if self.settings.mock:
                job.result = mock.run_mock(job.request, check_id=job.id, target_id=target.target_id, emit=job.emit,
                                           cancelled=job.cancel.is_set,
                                           default_target_ms=self.settings.latency_target_ms)
            else:
                provider = (McpProvider(McpClient(session["mcp_url"], job.token, client_name="query-check-agent"),
                                        check_digest=check_digest(
                                            target.target_id, job.request["sql"], job.request.get("parameters"),
                                            latency_target(job.request, self.settings.latency_target_ms)[0]))
                            if session else self.provider_factory(target, job.id))
                job.result = run_query_check(job.request, target, self.model, provider,
                                             check_id=job.id, data_dir=self.settings.data_dir, emit=job.emit,
                                             cancelled=job.cancel.is_set,
                                             default_target_ms=self.settings.latency_target_ms)
            error = job.result.get("error")
            self._finish(job, "failed" if error else "done", error)
        except Cancelled:
            self._finish(job, "cancelled")
        except Exception as exc:  # outside the runner (it reports its own failures): nothing was collected
            message = f"{type(exc).__name__}: {exc}"
            try:
                job.result = failure_result(job.request, target, job.id, "internal_error", message, retryable=False,
                                            default_target_ms=self.settings.latency_target_ms)
                self._finish(job, "failed", job.result["error"])
            except Exception:
                self._finish(job, "failed", {"code": "internal_error", "message": message, "retryable": False,
                                             "causes": ["internal_error"]})

    def _finish(self, job, status, error=None):
        job.token = None
        with self.lock:
            if job.status in TERMINAL:
                return
            if job.cancel.is_set() and status != "cancelled":
                # cancel() answered "cancelling" under this lock: the check ends cancelled, without its report,
                # even when the runner finished its last step meanwhile.
                status, error, job.result = "cancelled", None, None
            job.emit(status if status == "done" else "status", {"status": status})
            job.status, job.finished_at, job.error = status, _now(), error
        path = self.settings.data_dir / "checks" / f"{job.id}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({**job.view(), "request": job.request}, ensure_ascii=False, indent=1, default=str))


def create_router(manager, api_key):
    if not api_key:
        raise ValueError("query check API key must not be empty")
    router = APIRouter()

    def authenticate(x_api_key: Optional[str] = Header(default=None)):
        if not x_api_key or not hmac.compare_digest(x_api_key, api_key):
            raise ApiError(401, "unauthorized", "missing or wrong X-API-Key")

    auth = [Depends(authenticate)]

    @router.post("/v1/query-checks", status_code=202, dependencies=auth)
    def create_check(body: QueryCheckRequest):
        job = manager.submit(body.model_dump())
        return {"id": job.id, "status": "queued", "created_at": job.created_at}

    @router.get("/v1/query-checks/{check_id}", dependencies=auth)
    def get_check(check_id: str):
        return manager.get(check_id).view()

    @router.post("/v1/query-checks/{check_id}/cancel", dependencies=auth)
    def cancel_check(check_id: str):
        status = manager.cancel(check_id)
        return JSONResponse({"status": status}, status_code=200 if status == "cancelled" else 202)

    @router.get("/v1/query-checks/{check_id}/events", dependencies=auth)
    async def check_events(check_id: str):
        job = manager.get(check_id)

        async def stream():
            sent = 0
            while True:
                with job.lock:
                    pending, sent = job.events[sent:], len(job.events)
                for event, data in pending:
                    if event != "progress":
                        yield f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
                if job.status in TERMINAL and sent == len(job.events):
                    return
                await asyncio.sleep(0.5)

        return StreamingResponse(stream(), media_type="text/event-stream")

    return router


def install_error_handlers(app):
    @app.exception_handler(ApiError)
    async def _api_error(request, exc):
        return JSONResponse({"error": {"code": exc.code, "message": exc.message}}, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def _invalid(request, exc):
        first = exc.errors()[0] if exc.errors() else {}
        where = ".".join(str(p) for p in first.get("loc", ()) if p != "body")
        return JSONResponse({"error": {"code": "invalid_request", "message": f"{where}: {first.get('msg', 'invalid')}"}},
                            status_code=400)


def create_app(settings=None, *, manager=None):
    settings = settings or Settings.from_env()
    manager = manager or JobManager(settings)
    app = FastAPI(title="DBDP Query Check Agent", version="0.1.0", description="docs/query-check.md")
    app.state.manager = manager
    install_error_handlers(app)
    app.include_router(create_router(manager, settings.api_key))

    @app.get("/v1/health")
    def health():
        return {"status": "ok"}

    return app


def __getattr__(name):  # `uvicorn query_check.api.app:app` builds the app from the environment on first access
    if name == "app":
        global app
        app = create_app()
        return app
    raise AttributeError(name)
