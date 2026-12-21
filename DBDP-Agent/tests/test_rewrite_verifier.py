from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from rewrite.config import Settings
from rewrite.tools.clients import ToolClient, Transport
from rewrite.tools.sql import request_hash
from rewrite_verifier.api import ComparisonRecord, create_app


@pytest.fixture
def exchange():
    sql = "SELECT id FROM public.orders WHERE id = $1"
    candidate = "SELECT id FROM public.orders WHERE $1 = id"
    params = {"1": 42}
    request = {"target_id": "pg18", "sql": sql, "candidate_sql": candidate, "parameters": params,
        "request_hash": request_hash("pg18", sql, params), "candidate_hash": request_hash("pg18", candidate, params),
        "snapshot_id": "query_check:test", "case_id": "c1", "allowed_relations": [{"schema_name": "public", "table": "orders"}],
        "semantic_notes": "model notes", "execute": False}
    evidence = {**{k: request[k] for k in ("target_id", "request_hash", "candidate_hash", "snapshot_id")},
        "observed_at": datetime.now(timezone.utc), "evidence_id": "proof-1", "semantics": "passed",
        "method": "result_comparison", "reason": "Recorded comparison on one dataset"}
    return request, {"case_id": "c1", "allowed_relations": request["allowed_relations"],
        "comparison_snapshot": "pg-snapshot-1", "verification": evidence}


@pytest.mark.parametrize("semantics", ["passed", "failed"])
def test_rewrite_client_gets_only_stored_outcome_and_timestamp(exchange, semantics):
    request, record = exchange
    record["verification"]["semantics"] = semantics
    evidence = ComparisonRecord.model_validate(record)
    app = create_app([evidence], key="test-only-verifier")
    settings = Settings(api_key="test", knowledge_url="http://knowledge.invalid", tools_url="http://mcp.invalid",
        verifier_url="http://verifier.test", service_key="test-only-verifier", openai_key="unused")
    with TestClient(app, base_url=settings.verifier_url) as http:
        class SeparateVerifierTransport(Transport):
            def post(self, dependency, url, body, headers):
                assert url == "http://verifier.test/v1/tools/check-rewrite"
                return super().post(dependency, url, body, headers)

        result = ToolClient(settings, SeparateVerifierTransport(http)).verify(request)
    assert result == evidence.verification


@pytest.mark.parametrize("mutation", ["snapshot", "case", "relations", "stale", "future"])
def test_no_eligible_record_yields_unknown(exchange, mutation):
    request, record = exchange
    if mutation == "snapshot":
        request["snapshot_id"] = "another-request"
    if mutation == "case":
        request["case_id"] = "different-case"
    if mutation == "relations":
        request["allowed_relations"] = [{"schema_name": "other", "table": "orders"}]
    if mutation == "stale":
        record["verification"]["observed_at"] -= timedelta(seconds=301)
    if mutation == "future":
        record["verification"]["observed_at"] += timedelta(hours=1)
    with TestClient(create_app([ComparisonRecord.model_validate(record)], key="test-only-verifier")) as client:
        result = client.post("/v1/tools/check-rewrite", json=request, headers={"X-API-Key": "test-only-verifier"})
    assert result.status_code == 200
    assert result.json()["semantics"] == "unknown" and result.json()["method"] == "not_run"


@pytest.mark.parametrize("field,value", [("execute", True), ("execute", 0),
    ("sql", "DELETE FROM hidden_table"), ("candidate_hash", "0" * 64), ("parameters", {"1": "private_value"})])
def test_invalid_input_is_rejected_without_echo(exchange, field, value):
    request, _ = exchange
    request[field] = value
    with TestClient(create_app([], key="test-only-verifier")) as client:
        response = client.post("/v1/tools/check-rewrite", json=request, headers={"X-API-Key": "test-only-verifier"})
    assert response.status_code == 422
    assert response.json() == {"detail": "invalid verification request"}


def test_requires_auth_and_rejects_ambiguous_records(exchange):
    request, data = exchange
    evidence = ComparisonRecord.model_validate(data)
    with pytest.raises(ValueError, match="duplicate"):
        create_app([evidence, evidence], key="test-only-verifier")
    with TestClient(create_app([evidence], key="test-only-verifier")) as client:
        assert client.post("/v1/tools/check-rewrite", json=request).status_code == 401
