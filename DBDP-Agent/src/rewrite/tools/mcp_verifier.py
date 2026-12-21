"""Invoke the local MCP comparison tool on its own SQL-bound session."""

import re
from uuid import uuid4

import httpx

from monitoring_agent.tools.mcp import McpClient, McpInvalidResponse, McpResponseTimeout, McpUnavailable
from rewrite.core.models import Verification
from rewrite.tools.clients import DependencyError, decode


COMPARISON_TIMEOUT_SECONDS = 18


def verify_with_mcp(settings, transport, body):
    base = settings.comparison_mcp_url
    headers = {"X-Service-Key": settings.comparison_mcp_key}
    request_id = uuid4().hex
    fields = ("sql", "candidate_sql", "parameters", "snapshot_id", "case_id", "allowed_relations")
    ticket = transport.post("verifier", base + "/v1/sessions", {
        "purpose": "rewrite",
        "target_id": body["target_id"],
        "comparison": {"request_id": request_id, **{field: body[field] for field in fields}},
        "max_calls": 2,
        "ttl_seconds": 120,
    }, headers)
    session_id = ticket.get("session_id") if isinstance(ticket, dict) else None
    if not isinstance(session_id, str) or not re.fullmatch(r"ts_[0-9a-f]{32}", session_id):
        raise DependencyError("verifier", "verifier: invalid comparison session", kind="invalid_response")
    client = None
    try:
        token = ticket.get("token")
        if not isinstance(token, str) or not token:
            raise DependencyError("verifier", "verifier: missing comparison session token", kind="invalid_response")
        client = McpClient(base + "/mcp", token, client_name="rewrite-comparison", timeout_seconds=COMPARISON_TIMEOUT_SECONDS)
        client.open()
        if client.server_meta.get("purpose") != "rewrite":
            raise DependencyError("verifier", "verifier: wrong comparison session", kind="invalid_response")
        arguments = {"request_id": request_id}
        try:
            result, _ = client.call_tool("compare_rewrite", arguments)
        except McpResponseTimeout:
            # The same session serializes both calls and replays the first result if it finished.
            result, _ = client.call_tool("compare_rewrite", arguments)
        if not isinstance(result, dict) or result.get("status") != "success":
            raise DependencyError("verifier", "verifier: comparison tool failed")
        return decode(Verification, result.get("verification"), "verifier")
    except McpInvalidResponse:
        raise DependencyError("verifier", "verifier: invalid MCP response", kind="invalid_response") from None
    except McpUnavailable:
        raise DependencyError("verifier", "verifier: comparison tool unavailable") from None
    except (ValueError, KeyError, TypeError):
        raise DependencyError("verifier", "verifier: invalid MCP response", kind="invalid_response") from None
    finally:
        if client:
            client.close()
        try:
            transport.client.delete(base + "/v1/sessions/" + session_id, headers=headers, timeout=2)
        except httpx.HTTPError:
            pass
