"""Rewrite tool sessions.

- RewriteTools: a local session (POST /v1/sessions) bound to exactly one SQL comparison.
- RewriteSessionTools: a backend session (purpose "rewrite", DBDP-MCP#29) bound to the target and the original SQL and
  bindings of one Rewrite request. The candidate comes as a tool argument; the original never does.
"""

import hashlib
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from query_check.input.sql import inspect_input
from query_check.tools.local import LocalProvider
from rewrite.core.models import Relation
from rewrite.tools.sql import request_hash, validate_parameters, validate_select

from dbdp_mcp.tools.rewrite_comparison import collect_evidence

TOOL_NAME = "compare_rewrite"
CONTEXT_TOOL = "complete_rewrite_context"


def _comparison_name(target):
    """The comparison connection's name: the session's (mcp:rewrite:compare:<session id>, DBDP-MCP#53) for a backend
    session; a local target has no "compare" role and keeps the unnamed connection."""
    try:
        return target.application_name("compare")
    except KeyError:
        return None


class RewriteCheck(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    sql: str = Field(min_length=1, max_length=100_000)
    candidate_sql: str = Field(min_length=1, max_length=100_000)
    parameters: dict[str, Any]
    snapshot_id: str = Field(min_length=1, max_length=200)
    case_id: str = Field(min_length=1, max_length=200)
    allowed_relations: list[Relation] = Field(min_length=1, max_length=100)


class RewriteTools:
    definitions = [{"type": "function", "function": {
        "name": TOOL_NAME, "description": "Compare the original and candidate registered to this session.",
        "parameters": {"type": "object", "properties": {"request_id": {"type": "string"}},
                       "required": ["request_id"], "additionalProperties": False},
    }}]

    def __init__(self, target, check):
        self.target = target
        self.check = check
        for sql in (check.sql, check.candidate_sql):
            validate_select(sql)
            validate_parameters(sql, check.parameters)
        if len({relation.key() for relation in check.allowed_relations}) != len(check.allowed_relations):
            raise ValueError("duplicate relation")
        self.cached = None

    def open(self):
        pass

    def close(self):
        pass

    def cancel(self):
        # The short database statement timeout bounds execution of this session's comparison.
        pass

    def call(self, name, args, call_id):
        if args != {"request_id": self.check.request_id}:
            return {"status": "error", "error": "request does not match the comparison session"}, {}
        if self.cached is not None:
            return self.cached
        check = self.check
        result, record = collect_evidence(
            self.target.dsn(), target_id=self.target.target_id, original_sql=check.sql,
            candidate_sql=check.candidate_sql, parameters=check.parameters, case_id=check.case_id,
            snapshot_id=check.snapshot_id, allowed_relations=[r.model_dump() for r in check.allowed_relations],
            application_name=_comparison_name(self.target),
        )
        verification = record["verification"] if record else _not_run(self.target.target_id, check, result.reason)
        response = {"status": "success", "verification": verification}
        meta = {"comparison_snapshot": result.comparison_snapshot}
        if record is not None:
            response["comparison_record"] = record
            self.cached = response, meta
        return response, meta


class CandidateCheck(BaseModel):
    """compare_rewrite arguments in a backend session: everything but the original SQL and bindings."""
    model_config = ConfigDict(extra="forbid")
    request_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    candidate_sql: str = Field(min_length=1, max_length=100_000)
    snapshot_id: str = Field(min_length=1, max_length=200)
    case_id: str = Field(min_length=1, max_length=200)
    allowed_relations: list[Relation] = Field(min_length=1, max_length=100)


class ContextRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    snapshot_id: str = Field(min_length=1, max_length=200)
    missing_fields: list[str] = Field(default_factory=list, max_length=50)


class RewriteSessionTools:
    """Backend session for one Rewrite request: complete_rewrite_context and compare_rewrite.

    The original SQL and its bindings come from the backend (introspect `check`), so the agent can neither choose the
    target nor run other SQL as the original. complete_rewrite_context only plans (EXPLAIN, never executes).
    compare_rewrite runs both SELECTs only on staging targets with measuring allowed in this session, in one read-only
    snapshot (collect_evidence).
    """

    definitions = [
        {"type": "function", "function": {
            "name": CONTEXT_TOOL,
            "description": "Facts about the original SQL bound to this session: server version, whether its bindings "
                           "resolve to the planned tables, and its estimated plan with the bound values. Not executed.",
            "parameters": {"type": "object", "properties": {
                "snapshot_id": {"type": "string"},
                "missing_fields": {"type": "array", "items": {"type": "string"}}},
                "required": ["snapshot_id"], "additionalProperties": False}}},
        {"type": "function", "function": {
            "name": TOOL_NAME,
            "description": "Compare the original SQL bound to this session with a candidate in one read-only "
                           "snapshot (staging targets with measuring allowed in this session only).",
            "parameters": {"type": "object", "properties": {
                "request_id": {"type": "string"}, "candidate_sql": {"type": "string"},
                "snapshot_id": {"type": "string"}, "case_id": {"type": "string"},
                "allowed_relations": {"type": "array", "items": {"type": "object"}}},
                "required": ["request_id", "candidate_sql", "snapshot_id", "case_id", "allowed_relations"],
                "additionalProperties": False}}},
    ]

    def __init__(self, target, audit_path, check, allowed=None):
        """check: {"sql", "parameters"} from the backend; raises ValueError for anything but one SELECT."""
        sql, parameters = (check or {}).get("sql"), (check or {}).get("parameters") or {}
        validate_select(sql)
        validate_parameters(sql, parameters)
        self.target, self.sql, self.parameters = target, sql, parameters
        self.request_hash = request_hash(target.target_id, sql, parameters)
        # Rewrite recomputes this from its own request and refuses a session bound to another one.
        self.check_digest = self.request_hash
        if allowed is not None:
            self.definitions = [d for d in self.definitions if d["function"]["name"] in allowed]
        self.provider = LocalProvider(target, audit_path)
        self.context = inspect_input(sql, parameters)
        self.compared = {}   # (request_id, candidate hash) -> completed (result, meta)

    def open(self):
        self.provider.open()

    def close(self):
        self.provider.close()

    def cancel(self):
        conn = self.provider.executor.conn
        if conn is not None and not conn.closed:
            conn.cancel_safe()

    def call(self, name, args, call_id):
        if name not in {d["function"]["name"] for d in self.definitions}:
            return {"status": "error", "error": f"tool {name!r} is not offered in this session"}, {}
        try:
            if name == CONTEXT_TOOL:
                return self._context(ContextRequest.model_validate(args), call_id), {}
            return self._compare(CandidateCheck.model_validate(args))
        except ValidationError:
            return {"status": "error", "error": "invalid arguments"}, {}

    def _context(self, request, call_id):
        """A Rewrite ContextSupplement. Only values observed here; schema_revision is the backend's, not ours."""
        supplement = {"target_id": self.target.target_id, "request_hash": self.request_hash,
                      "snapshot_id": request.snapshot_id,
                      "observed_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                      "schema_revision": None, "db_version": None, "bindings_verified": None, "metrics": {},
                      "schema": None, "plan": None}
        result = self.provider.execution_plan(self.context, call_id, analyze=False)
        if result.get("status") != "success":
            # Planning failed with these bindings: report it, do not guess any value.
            return {"status": "success", "supplement": supplement, "note": "the bound SQL could not be planned"}
        identity = (result.get("_facts") or {}).get("plan_identity") or {}
        supplement["db_version"] = identity.get("server_version")
        # True only when every referenced table resolved to the tables the planner scanned (DBDP-Agent LocalProvider).
        supplement["bindings_verified"] = True if identity.get("relations") else None
        data = result["data"]
        generic = bool(data.get("generic_plan"))
        values = [self.parameters[k] for k in sorted(self.parameters, key=int)]
        if not generic and not all(isinstance(v, str) for v in values):
            # Rewrite's plan contract records bound values as the strings that were observed (handoff samples).
            # Writing a number as text would claim a value that never ran, so the plan is left out.
            return {"status": "success", "supplement": supplement,
                    "note": "the plan is omitted: its bound values are not all strings"}
        plan = {k: v for k, v in data.items() if k not in {"status", "note", "signals", "parameters"}}
        plan.update(mode="estimated", generic_plan=generic, source="agent", evidence_id=call_id,
                    params_used=None if generic else values)
        supplement["plan"] = plan
        return {"status": "success", "supplement": supplement}

    def _compare(self, args):
        key = (args.request_id, hashlib.sha256(args.candidate_sql.encode()).hexdigest())
        if key in self.compared:
            return self.compared[key]
        check = RewriteCheck(request_id=args.request_id, sql=self.sql, candidate_sql=args.candidate_sql,
                             parameters=self.parameters, snapshot_id=args.snapshot_id, case_id=args.case_id,
                             allowed_relations=args.allowed_relations)
        if self.target.environment != "staging":
            # The comparison executes both statements; production targets get no comparison at all.
            return {"status": "success", "verification": _not_run(
                self.target.target_id, check, "result comparison runs only on staging targets")}, {}
        if not self.target.allow_explain_analyze:
            # The backend turns measuring off for the session, e.g. while an automatic incident is open on the target
            # (DBDP-Server#148): running both statements again would add load, so the comparison is not run either.
            return {"status": "success", "verification": _not_run(
                self.target.target_id, check,
                "measuring is turned off for this session (e.g. an incident is open on the target)")}, {}
        try:
            tools = RewriteTools(self.target, check)
        except ValueError:
            return {"status": "error", "error": "the candidate is not a single SELECT with the same bindings"}, {}
        result, meta = tools.call(TOOL_NAME, {"request_id": args.request_id}, None)
        if "comparison_record" in result:
            self.compared[key] = (result, meta)
        return result, meta


def _not_run(target_id, check, reason):
    return {"target_id": target_id,
            "request_hash": request_hash(target_id, check.sql, check.parameters),
            "candidate_hash": request_hash(target_id, check.candidate_sql, check.parameters),
            "snapshot_id": check.snapshot_id,
            "observed_at": datetime.now(timezone.utc).isoformat(),
            "evidence_id": "mcp-comparison-" + uuid4().hex,
            "method": "not_run", "semantics": "unknown", "reason": reason, "performance": "not_run"}
