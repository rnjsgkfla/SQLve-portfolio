"""Raw tool values must not escape through metadata, polling or stored diagnoses."""
import json

import pytest
from fastapi.testclient import TestClient

from monitoring_agent.api.app import DiagnosisRequest, create_app
from monitoring_agent.config import Settings, Target
from monitoring_agent.core.evidence import tool_metadata


@pytest.mark.parametrize("tool,result,rows", [
    ("execute_sql", {"status": "success", "result": [["private-value"]], "truncated": True}, 1),
    ("execute_sql", {"status": "error", "error": "private-value"}, None),
    ("read_log", {"status": "success", "lines": ["private-value"]}, None),
    ("query_metrics", {"status": "success", "data": {"label": "private-value"}}, None),
    ("explain_plan", {"status": "success", "plan": "private-value"}, None),
])
def test_metadata_allowlist(tool, result, rows):
    item = {"id": "call-1", "tool": tool, "observed_at": "2026-11-26T00:00:00Z",
            "result": result, "extra": "private-value"}
    metadata = tool_metadata(item)
    assert "private-value" not in json.dumps(metadata)
    assert metadata == {"id": "call-1", "tool": tool, "observed_at": item["observed_at"],
                        "status": result["status"], "rows": rows, "truncated": result.get("truncated", False)}
    assert tool_metadata(metadata) == metadata


def test_polling_and_saved_diagnosis_strip_legacy_results(tmp_path):
    settings = Settings(api_key="test-key", data_dir=tmp_path, mock=True,
                        targets={"pg": Target("pg", "UNUSED")})
    with TestClient(create_app(settings)) as client:
        manager = client.app.state.manager
        manager.pool.submit = lambda *args: None
        job = manager.submit(DiagnosisRequest(target_id="pg", mode="incident",
            alert={"source": "user", "text": "test"}).model_dump(mode="python"))
        job.result = {"usage": {}, "report": {}, "route": "human_review", "tool_evidence": [
            {"id": f"call-{i}", "tool": "execute_sql", "observed_at": "2026-11-26T00:00:00Z",
             "result": {"status": "success", "result": [["private-value" * 2500]]}}
            for i in range(30)]}
        manager._finish(job, "done")
        response = client.get(f"/v1/diagnoses/{job.id}", headers={"X-API-Key": "test-key"})
        stored = (tmp_path / "diagnoses" / f"{job.id}.json").read_text()
        assert response.status_code == 200
        assert "private-value" not in response.text + stored
        assert len(response.content) < 10000
        assert len(response.json()["tool_evidence"]) == 30
        assert json.loads(stored)["tool_evidence"] == response.json()["tool_evidence"]
