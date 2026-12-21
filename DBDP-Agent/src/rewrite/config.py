"""Environment-only configuration; .env is not read or modified automatically."""
import os
from dataclasses import dataclass, field


@dataclass(frozen=True)
class Settings:
    api_key: str
    knowledge_url: str
    tools_url: str
    service_key: str
    openai_key: str
    verifier_url: str | None = field(default=None, kw_only=True)
    comparison_mcp_url: str | None = field(default=None, kw_only=True)
    comparison_mcp_key: str | None = field(default=None, kw_only=True)
    # MCP endpoint of backend-issued rewrite sessions (DBDP-MCP#29); used only when a request carries X-Tool-Session.
    mcp_url: str | None = field(default=None, kw_only=True)
    embedding_model: str = "text-embedding-3-small"
    embedding_dimensions: int = 1536
    model: str = "gpt-6.1-terra"
    timeout_seconds: float = 30
    request_budget_seconds: int = field(default=100, kw_only=True)
    max_evidence_age_seconds: int = 300
    max_handoff_age_seconds: int = 86400
    top_k: int = 20
    case_store_url: str | None = None

    def __post_init__(self):
        if type(self.top_k) is not int or not 1 <= self.top_k <= 50:
            raise ValueError("REWRITE_SEARCH_TOP_K must be an integer in [1, 50]")
        if bool(self.comparison_mcp_url) != bool(self.comparison_mcp_key):
            raise ValueError("configure both REWRITE_COMPARISON_MCP_URL and REWRITE_COMPARISON_MCP_KEY")

    @classmethod
    def from_env(cls):
        required = ["REWRITE_API_KEY", "REWRITE_KNOWLEDGE_URL", "REWRITE_TOOLS_URL",
                    "REWRITE_SERVICE_KEY", "OPENAI_API_KEY"]
        missing = [key for key in required if not os.environ.get(key)]
        if missing:
            raise RuntimeError("missing settings: " + ", ".join(missing))
        def positive_int(name, default):
            value = int(os.environ.get(name, str(default)))
            if value <= 0:
                raise RuntimeError(f"{name} must be positive")
            return value

        return cls(api_key=os.environ["REWRITE_API_KEY"],
                   knowledge_url=os.environ["REWRITE_KNOWLEDGE_URL"].rstrip("/"),
                   case_store_url=os.environ.get("REWRITE_CASE_STORE_URL", "").rstrip("/") or None,
                   tools_url=os.environ["REWRITE_TOOLS_URL"].rstrip("/"),
                   service_key=os.environ["REWRITE_SERVICE_KEY"],
                   openai_key=os.environ["OPENAI_API_KEY"],
                   embedding_model=os.environ.get("REWRITE_EMBEDDING_MODEL", cls.embedding_model),
                   embedding_dimensions=int(os.environ.get("REWRITE_EMBEDDING_DIMENSIONS", "1536")),
                   top_k=int(os.environ.get("REWRITE_SEARCH_TOP_K", cls.top_k)),
                   model=os.environ.get("REWRITE_MODEL", cls.model),
                   request_budget_seconds=positive_int("REWRITE_REQUEST_BUDGET_SECONDS", cls.request_budget_seconds),
                   max_evidence_age_seconds=positive_int("REWRITE_EVIDENCE_MAX_AGE_SECONDS", 300),
                   max_handoff_age_seconds=positive_int("REWRITE_HANDOFF_MAX_AGE_SECONDS", 86400),
                   verifier_url=os.environ.get("REWRITE_VERIFIER_URL", "").rstrip("/") or None,
                   comparison_mcp_url=os.environ.get("REWRITE_COMPARISON_MCP_URL", "").rstrip("/") or None,
                   comparison_mcp_key=os.environ.get("REWRITE_COMPARISON_MCP_KEY") or None,
                   mcp_url=os.environ.get("REWRITE_MCP_URL", "").rstrip("/") or None)
