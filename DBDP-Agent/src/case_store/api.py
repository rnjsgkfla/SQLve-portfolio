"""Local tuning-case API compatible with Rewrite's search contract."""
import math
import os
import secrets
from typing import Literal

import psycopg
from fastapi import FastAPI, Header, HTTPException
from psycopg.rows import dict_row
from pydantic import Field, ValidationError, model_validator

from rewrite.config import Settings
from rewrite.core.models import ApprovedCase, Contract, SearchResult

PREPROCESSING_VERSION = "rewrite-search-v1"


class SearchRequest(Contract):
    target_id: str = Field(min_length=1)
    vector: list[float] = Field(min_length=1, max_length=16000)
    embedding_model: str = Field(min_length=1)
    dimensions: int = Field(gt=0, le=16000)
    top_k: int = Field(gt=0, le=50)
    approval_status: Literal["approved"]

    @model_validator(mode="after")
    def vector_is_usable(self):
        if len(self.vector) != self.dimensions:
            raise ValueError("vector length differs from dimensions")
        # pgvector stores float32 values. Bound the input to avoid overflow in cosine sums.
        if not all(math.isfinite(x) and abs(x) <= 1e12 for x in self.vector):
            raise ValueError("vector entries must be finite and in range")
        if max(map(abs, self.vector)) < 1e-18:
            raise ValueError("vector norm is zero or too small")
        return self


def vector_literal(values):
    return "[" + ",".join(map(str, values)) + "]"


def create_app():
    app = FastAPI(title="DBDP Case Store")
    dsn = os.environ["CASE_STORE_DSN"]
    api_key = os.environ["REWRITE_SERVICE_KEY"]
    if not api_key:
        raise RuntimeError("REWRITE_SERVICE_KEY must be nonempty")
    model = os.getenv("REWRITE_EMBEDDING_MODEL", Settings.embedding_model)
    dimensions = int(os.getenv("REWRITE_EMBEDDING_DIMENSIONS", str(Settings.embedding_dimensions)))

    @app.post("/v1/cases/search", response_model=SearchResult)
    def search(request: SearchRequest, x_api_key: str = Header(default="")):
        if not secrets.compare_digest(x_api_key.encode(), api_key.encode()):
            raise HTTPException(401, "invalid API key")
        if (request.embedding_model, request.dimensions) != (model, dimensions):
            raise HTTPException(422, "embedding model or dimensions do not match")
        try:
            # Without a connection registry, a target is its own DB identifier.
            with psycopg.connect(dsn, connect_timeout=3, row_factory=dict_row) as conn:
                conn.execute("SET LOCAL statement_timeout = '5s'")
                rows = conn.execute(
                    """
                    SELECT c.wire_case,
                           greatest(-1, least(1, 1 - (e.embedding OPERATOR(public.<=>) %s::public.vector))) AS score
                    FROM case_store.tuning_cases c JOIN case_store.tuning_case_embeddings e USING (case_id)
                    WHERE (c.target_id = %s OR c.wire_case->>'db_key' = %s)
                      AND c.validation_status = 'validated' AND c.approval_status = 'approved'
                      AND c.performance_improved AND c.split_partition = 'search'
                      AND c.approved_at <= now()
                      AND (c.valid_until IS NULL OR c.valid_until >= now())
                      AND e.model = %s AND e.dimensions = %s AND e.preprocessing_version = %s
                    ORDER BY score DESC, c.case_id
                    LIMIT %s
                    """,
                    (vector_literal(request.vector), request.target_id, request.target_id, model, dimensions,
                     PREPROCESSING_VERSION, request.top_k),
                ).fetchall()
            matches = [{"score": row["score"], "case": ApprovedCase.model_validate(row["wire_case"])}
                       for row in rows]
            return SearchResult(embedding_model=model, dimensions=dimensions, matches=matches,
                                db_key=request.target_id, db_targets=[request.target_id])
        except (psycopg.Error, ValidationError) as exc:
            raise HTTPException(503, "case store unavailable or invalid") from exc

    return app
