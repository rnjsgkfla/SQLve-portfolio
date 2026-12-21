"""Serve trusted, previously collected evidence. This process does not connect to PostgreSQL."""

import hmac
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal
from uuid import uuid4

from fastapi import FastAPI, Header, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import Field, TypeAdapter, field_validator, model_validator

from rewrite.core.models import Contract, Relation, Verification
from rewrite.core.policy import fresh
from rewrite.tools.sql import request_hash, validate_parameters, validate_select


class CheckRequest(Contract):
    target_id: str = Field(min_length=1)
    sql: str = Field(min_length=1, max_length=100_000)
    candidate_sql: str = Field(min_length=1, max_length=100_000)
    parameters: dict[str, Any]
    request_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    candidate_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    snapshot_id: str = Field(min_length=1)
    case_id: str = Field(min_length=1)
    allowed_relations: list[Relation] = Field(min_length=1)
    semantic_notes: str
    execute: Literal[False]

    @field_validator("execute", mode="before")
    @classmethod
    def forbid_execution(cls, value):
        if value is not False:
            raise ValueError("execute must be false")
        return value


class ComparisonRecord(Contract):
    case_id: str = Field(min_length=1)
    allowed_relations: list[Relation] = Field(min_length=1)
    comparison_snapshot: str = Field(min_length=1)
    verification: Verification

    @model_validator(mode="after")
    def comparison_only(self):
        result = self.verification
        if (result.method != "result_comparison" or result.semantics not in {"passed", "failed"}
                or result.performance != "not_run" or result.candidate_plan is not None
                or result.original_ms is not None or result.candidate_ms is not None):
            raise ValueError("this store accepts completed result comparisons only")
        relation_set(self.allowed_relations)
        return self


def relation_set(relations):
    keys = frozenset(r.key() for r in relations)
    if len(keys) != len(relations):
        raise ValueError("duplicate relation")
    return keys


def _lookup_key(result, case_id, relations):
    return (result.target_id, result.request_hash, result.candidate_hash, result.snapshot_id,
            case_id, relation_set(relations))


def create_app(records=None, *, key=None, max_age_seconds=None):
    api_key = os.environ.get("REWRITE_SERVICE_KEY", "") if key is None else key
    if not api_key:
        raise ValueError("REWRITE_SERVICE_KEY must not be empty")
    max_age = int(os.environ.get("REWRITE_EVIDENCE_MAX_AGE_SECONDS", "300")) if max_age_seconds is None else max_age_seconds
    if max_age <= 0:
        raise ValueError("evidence maximum age must be positive")
    if records is None:
        records = TypeAdapter(list[ComparisonRecord]).validate_json(
            Path(os.environ["REWRITE_VERIFIER_EVIDENCE_FILE"]).read_bytes())
    index = {}
    evidence_ids = set()
    for record in records:
        lookup = _lookup_key(record.verification, record.case_id, record.allowed_relations)
        if lookup in index or record.verification.evidence_id in evidence_ids:
            raise ValueError("duplicate comparison evidence")
        index[lookup] = record.verification
        evidence_ids.add(record.verification.evidence_id)

    app = FastAPI(title="Local Rewrite Verification Evidence")

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        return JSONResponse(status_code=422, content={"detail": "invalid verification request"})

    @app.get("/v1/health")
    def health():
        return {"status": "ok"}

    @app.post("/v1/tools/check-rewrite", response_model=Verification)
    def verify(body: CheckRequest, x_api_key: str = Header(default="")):
        if not hmac.compare_digest(x_api_key.encode(), api_key.encode()):
            raise HTTPException(401, "invalid API key")
        try:
            for sql, supplied in [(body.sql, body.request_hash), (body.candidate_sql, body.candidate_hash)]:
                validate_select(sql)
                validate_parameters(sql, body.parameters)
                if request_hash(body.target_id, sql, body.parameters) != supplied:
                    raise ValueError("request identity differs")
            lookup = _lookup_key(body, body.case_id, body.allowed_relations)
        except ValueError:
            raise HTTPException(422, "invalid verification request") from None
        now = datetime.now(timezone.utc)
        evidence = index.get(lookup)
        if evidence and fresh(evidence.observed_at, now, max_age):
            return evidence
        return Verification(target_id=body.target_id, request_hash=body.request_hash, candidate_hash=body.candidate_hash,
            snapshot_id=body.snapshot_id, observed_at=now, evidence_id="lookup-" + uuid4().hex,
            semantics="unknown", method="not_run", reason="No current comparison evidence matches this request.")

    return app
