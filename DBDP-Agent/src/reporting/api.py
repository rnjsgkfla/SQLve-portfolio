"""Stateless report API: uvicorn reporting.api:app --port 8003."""
import hmac
import os

from fastapi import APIRouter, Depends, FastAPI, Header, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from reporting.builder import build_report
from reporting.input import BuildRequest
from reporting.models import Report
from reporting.models import Entry


def install_error_handlers(app):
    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        # Never echo input/ctx, user-defined extra field names, or exception text.
        fields = {"body", *BuildRequest.model_fields, *Entry.model_fields}
        errors = [{"loc": [part if type(part) is int or part in fields else "<extra>"
                           for part in error.get("loc", ())],
                   "msg": "Field required" if error["type"] == "missing" else "Invalid request field"}
                  for error in exc.errors()]
        return JSONResponse(status_code=422, content={"detail": errors})


def create_router(api_key):
    if not api_key:
        raise ValueError("REPORT_API_KEY must not be empty")

    def authenticate(x_api_key: str | None = Header(default=None)):
        if not x_api_key or not hmac.compare_digest(x_api_key, api_key):
            raise HTTPException(401, "missing or wrong X-API-Key")

    router = APIRouter()

    @router.post("/v1/reports/build", response_model=Report, dependencies=[Depends(authenticate)])
    def build(request: BuildRequest):
        try:
            return build_report(request)
        except ValueError as exc:
            # Do not return validation exceptions that may contain source SQL/parameters.
            raise HTTPException(422, {"code": "invalid_report_source",
                                      "message": "Source payload or identity is inconsistent with the report contract."}) from exc

    return router


def create_app(api_key=None):
    app = FastAPI(title="DBDP Report Builder", version="1.1")
    install_error_handlers(app)
    app.include_router(create_router(os.environ.get("REPORT_API_KEY") if api_key is None else api_key))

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
