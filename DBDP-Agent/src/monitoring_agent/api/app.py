"""HTTP API of the AI server (docs/api-spec.md section 3).

uvicorn monitoring_agent.api.app:app  (settings from the environment, see .env.example)
"""
import asyncio
import hmac
import json
import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Literal, Optional

import psycopg
from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field, model_validator

from monitoring_agent.api.mock import run_mock
from monitoring_agent.config import Settings
from monitoring_agent.core.evidence import tool_metadata
from monitoring_agent.core.llm import ModelConfig, ModelError, ResponsesModel
from monitoring_agent.runner import Cancelled, run_diagnosis
from monitoring_agent.api.tool_session import ToolSession, check_target_id, split_token, target_of
from monitoring_agent.tools.mcp import McpClient, McpExecutor
from monitoring_agent.tools.postgres import AuditLog, TargetUnreachable

TERMINAL = ("done", "failed", "cancelled")


# ---- request schema (3.1) -------------------------------------------------------------------
class Alert(BaseModel):
    source: Literal["alertmanager", "user", "schedule"]
    received_at: Optional[datetime] = None
    alertmanager_alerts: Optional[list[dict]] = None
    text: Optional[str] = Field(default=None, max_length=4000)
    sql: Optional[str] = None
    severity: Optional[str] = None

    @model_validator(mode="after")
    def _by_source(self):
        if self.source == "alertmanager" and not self.alertmanager_alerts:
            raise ValueError("alert.alertmanager_alerts is required when alert.source is alertmanager")
        if self.source == "user" and not (self.text and self.text.strip()):
            raise ValueError("alert.text is required when alert.source is user")
        return self


class Options(BaseModel):
    max_turns: int = Field(default=30, ge=1, le=30)
    language: Literal["en", "ko"] = "en"


class DiagnosisRequest(BaseModel):
    mode: Literal["incident", "query_check"]
    target_id: str
    alert: Alert
    options: Options = Options()
    client_ref: Optional[str] = None
    tool_session: Optional[ToolSession] = None   # tools through the MCP tool server (api/tool_session.py)

    @model_validator(mode="after")
    def _query_check_sql(self):
        if self.mode == "query_check" and not self.alert.sql:
            raise ValueError("alert.sql is required when mode is query_check")
        return self


# ---- errors (5) ------------------------------------------------------------------------------
class ApiError(Exception):
    def __init__(self, status, code, message, **extra):
        self.status, self.code, self.message, self.extra = status, code, message, extra


def _error_body(code, message, retryable=False, **extra):
    return {"error": {"code": code, "message": message, "retryable": retryable, **extra}}


def _now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ---- jobs ------------------------------------------------------------------------------------
class Job:
    def __init__(self, request):
        self.id = "dg_" + uuid.uuid4().hex
        self.request, self.token = split_token(request)  # the token stays in memory only
        self.status = "queued"
        self.created_at = _now()
        self.started_at = self.finished_at = None
        self.progress = {"turn": 0, "max_turns": request["options"]["max_turns"]}
        self.result = None
        self.error = None
        self.events = []
        self.cancel = threading.Event()
        self.lock = threading.Lock()

    def emit(self, event, data):
        with self.lock:
            if event == "progress":
                self.progress = data
            self.events.append((event, data))

    def view(self):
        body = {"id": self.id, "client_ref": self.request.get("client_ref"), "target_id": self.request["target_id"], "status": self.status,
                "created_at": self.created_at, "started_at": self.started_at, "finished_at": self.finished_at,
                "progress": self.progress, "error": self.error}
        if self.result:
            body["usage"] = self.result["usage"]
            if self.status == "done":
                body["report"], body["route"] = self.result["report"], self.result["route"]
                body["tool_evidence"] = [tool_metadata(item) for item in self.result.get("tool_evidence", [])]
                # Rewrite input (docs/api-spec.md). Contains the observed SQL and bound values: internal only.
                body["rewrite_handoff"] = self.result.get("rewrite_handoff")
                body["rewrite_handoff_status"] = self.result.get("rewrite_handoff_status") or {
                    "status": "not_applicable", "reasons": ["not_built"]}
        return body


class JobManager:
    def __init__(self, settings):
        self.settings = settings
        self.jobs = {}
        self.busy = {}  # target_id -> job id (one diagnosis per target, spec 3.1)
        self.lock = threading.Lock()
        self.pool = ThreadPoolExecutor(max_workers=int(os.environ.get("MONITORING_AGENT_MAX_CONCURRENT", "4")))
        self.model = None if settings.mock else ResponsesModel(ModelConfig.from_env())

    def submit(self, request):
        target_id = request["target_id"]
        if request.get("tool_session"):
            problem = check_target_id(request)
            if problem:
                raise ApiError(400, "invalid_request", problem)
        elif target_id not in self.settings.targets:
            raise ApiError(404, "unknown_target", f"target {target_id!r} is not registered")
        if request["mode"] == "query_check":
            raise ApiError(501, "not_implemented", "mode query_check is not available in v0")
        with self.lock:
            running = self.busy.get(target_id)
            if running:
                raise ApiError(409, "target_busy", f"a diagnosis of {target_id} is in progress", diagnosis_id=running)
            job = Job(request)
            self.jobs[job.id] = job
            self.busy[target_id] = job.id
        self.pool.submit(self._run, job)
        return job

    def get(self, diagnosis_id):
        job = self.jobs.get(diagnosis_id)
        if job is None:
            raise ApiError(404, "not_found", f"diagnosis {diagnosis_id} not found")
        return job

    def cancel(self, diagnosis_id):
        job = self.get(diagnosis_id)
        # Same lock as the worker's start, so a job is either cancelled while queued (the worker then never
        # starts it) or already running (the worker sees the flag and stops).
        with self.lock:
            if job.status in TERMINAL:
                raise ApiError(409, "already_finished", f"diagnosis {diagnosis_id} is already {job.status}")
            job.cancel.set()
            queued = job.status == "queued"
        if queued:
            self._finish(job, "cancelled")
        return job

    def _start(self, job):
        """queued -> running, atomically with cancel(); False when the job was cancelled first."""
        with self.lock:
            if job.status != "queued" or job.cancel.is_set():
                return False
            job.status, job.started_at = "running", _now()
            job.emit("status", {"status": "running"})
            return True

    def _run(self, job):
        if self._start(job):
            self._execute(job)

    def _execute(self, job):
        try:
            if self.settings.mock:
                job.result = run_mock(job.request, emit=job.emit, cancelled=job.cancel.is_set)
            elif job.request.get("tool_session"):
                session = job.request["tool_session"]
                target = target_of(session)
                executor = McpExecutor(
                    McpClient(session["mcp_url"], job.token, client_name="monitoring-agent"),
                    AuditLog(self.settings.data_dir / "audit" / f"{job.id}.jsonl"),
                    allow_explain_analyze=target.allow_explain_analyze)
                job.result = run_diagnosis(job.request, target, self.model, data_dir=self.settings.data_dir,
                                           diagnosis_id=job.id, emit=job.emit, cancelled=job.cancel.is_set,
                                           executor=executor)
            else:
                job.result = run_diagnosis(job.request, self.settings.targets[job.request["target_id"]], self.model,
                                           data_dir=self.settings.data_dir, diagnosis_id=job.id,
                                           emit=job.emit, cancelled=job.cancel.is_set)
            self._finish(job, "done")
        except Cancelled:
            self._finish(job, "cancelled")
        except TargetUnreachable as exc:
            self._finish(job, "failed", {"code": "target_unreachable", "message": str(exc),
                                         "retryable": getattr(exc, "retryable", True)})
        except ModelError as exc:
            self._finish(job, "failed", {"code": "model_error", "message": str(exc), "retryable": True})
        except Exception as exc:  # never leave a job running
            self._finish(job, "failed", {"code": "internal", "message": f"{type(exc).__name__}: {exc}",
                                         "retryable": False})

    def _finish(self, job, status, error=None):
        job.token = None
        with self.lock:
            if job.status in TERMINAL:
                return
            # The last event goes out before the status turns terminal, so an event stream that stops on a
            # terminal status has always sent it.
            job.emit(status if status == "done" else "status", {"status": status})
            job.status, job.finished_at, job.error = status, _now(), error
            if self.busy.get(job.request["target_id"]) == job.id:
                del self.busy[job.request["target_id"]]
        self._save(job)

    def _save(self, job):
        path = self.settings.data_dir / "diagnoses" / f"{job.id}.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps({**job.view(), "request": job.request}, ensure_ascii=False, indent=1, default=str))


# ---- app -------------------------------------------------------------------------------------
def create_app(settings=None):
    settings = settings or Settings.from_env()
    manager = JobManager(settings)
    app = FastAPI(title="Monitoring Agent AI server", version="0.1.0",
                  description="PostgreSQL bottleneck diagnosis (docs/api-spec.md)")
    app.state.manager = manager

    @app.exception_handler(ApiError)
    async def _api_error(request, exc):
        return JSONResponse(_error_body(exc.code, exc.message, **exc.extra), status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    async def _invalid(request, exc):
        first = exc.errors()[0] if exc.errors() else {}
        where = ".".join(str(p) for p in first.get("loc", ()) if p != "body")
        return JSONResponse(_error_body("invalid_request", f"{where}: {first.get('msg', 'invalid request')}"),
                            status_code=400)

    def require_key(x_api_key: Optional[str] = Header(default=None)):
        if not x_api_key or not hmac.compare_digest(x_api_key, settings.api_key):
            raise ApiError(401, "unauthorized", "missing or wrong X-API-Key")

    auth = [Depends(require_key)]

    @app.post("/v1/diagnoses", status_code=202, dependencies=auth)
    def create_diagnosis(body: DiagnosisRequest):
        job = manager.submit(body.model_dump(mode="python"))
        # Status at acceptance; the worker may already have started it.
        return {"id": job.id, "status": "queued", "created_at": job.created_at}

    @app.get("/v1/diagnoses/{diagnosis_id}", dependencies=auth)
    def get_diagnosis(diagnosis_id: str):
        return manager.get(diagnosis_id).view()

    @app.post("/v1/diagnoses/{diagnosis_id}/cancel", dependencies=auth)
    def cancel_diagnosis(diagnosis_id: str):
        manager.cancel(diagnosis_id)
        return {"status": "cancelled"}

    @app.get("/v1/diagnoses/{diagnosis_id}/events", dependencies=auth)
    async def diagnosis_events(diagnosis_id: str, request: Request):
        job = manager.get(diagnosis_id)

        async def stream():
            sent = 0
            while True:
                with job.lock:
                    pending, sent = job.events[sent:], len(job.events)
                for event, data in pending:
                    if event != "progress":
                        yield f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
                if job.status in TERMINAL and sent == len(job.events) or await request.is_disconnected():
                    return
                await asyncio.sleep(0.5)

        return StreamingResponse(stream(), media_type="text/event-stream")

    @app.get("/v1/health")
    def health():
        """Liveness only: no key, no target names, no database connections."""
        return {"status": "ok"}

    @app.get("/v1/health/targets", dependencies=auth)
    def health_targets():
        checks = {}
        for target_id, target in settings.targets.items():
            if settings.mock:
                checks[target_id] = "mock"
                continue
            try:
                with psycopg.connect(target.dsn(), connect_timeout=3):
                    checks[target_id] = "ok"
            except Exception as exc:
                checks[target_id] = f"error: {type(exc).__name__}"
        # Which optional tools each target offers (configuration only; the sources are not contacted here).
        sources = {target_id: {"query_metrics": bool(target.prometheus_url), "read_log": bool(target.log_dir)}
                   for target_id, target in settings.targets.items()}
        return {"status": "ok", "model": "mock" if settings.mock else manager.model.config.model,
                "targets": list(settings.targets), "target_checks": checks, "target_sources": sources}

    return app


def __getattr__(name):  # `uvicorn monitoring_agent.api.app:app` builds the app from the environment on first access
    if name == "app":
        global app
        app = create_app()
        return app
    raise AttributeError(name)
