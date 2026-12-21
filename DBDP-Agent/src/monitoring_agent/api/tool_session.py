"""tool_session: the optional request field that sends the agent's tools through the MCP tool server.

The backend issues the session (POST /internal/v1/tool-sessions) and passes {mcp_url, token, target} to the agent.
With it, the agent opens no database connection: every tool call goes to the tool server, which holds the target's
connection for this session only. Without it, the agent uses its own registered targets as before.

The token is a bearer credential: split_token() takes it out of the request before the request is kept, shown or
written to disk (var/diagnoses, var/checks); the job keeps it in memory until the run ends.
"""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from monitoring_agent.config import Target


class ToolSessionTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_id: str = Field(min_length=1, max_length=128)
    environment: Literal["staging", "production"]
    allow_explain_analyze: bool

    @model_validator(mode="after")
    def _no_measurement_on_production(self):
        if self.allow_explain_analyze and self.environment == "production":
            raise ValueError("EXPLAIN ANALYZE cannot be allowed on a production target")
        return self


class ToolSession(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mcp_url: str = Field(pattern=r"^https?://", max_length=512)
    token: str = Field(min_length=16, max_length=512, repr=False)
    target: ToolSessionTarget


def split_token(request):
    """(request without the token, token or None). The request keeps mcp_url and target for the record."""
    session = request.get("tool_session")
    if not session:
        return request, None
    kept = {**request, "tool_session": {k: v for k, v in session.items() if k != "token"}}
    return kept, session["token"]


def check_target_id(request):
    """With a tool session the request's target_id must name the session's target (one name in reports and locks)."""
    session = request.get("tool_session")
    if session and session["target"]["target_id"] != request["target_id"]:
        return (f"target_id {request['target_id']!r} differs from the tool session's target "
                f"{session['target']['target_id']!r}")
    return None


def target_of(session):
    """A Target for prompts and reports; it has no connection string (the tool server holds it)."""
    t = session["target"]
    return Target(t["target_id"], "", t["environment"], t["allow_explain_analyze"])
