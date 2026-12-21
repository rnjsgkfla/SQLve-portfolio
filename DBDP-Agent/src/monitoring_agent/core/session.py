"""One diagnosis: the ReAct loop measured on DBA-Bench, with tool execution left to the caller.

Ported from the measured agent's Session (free SQL mode, structured report v2). The loop rules are unchanged:
one tool call per model turn, a rejected SQL statement costs a turn, the submit tool is forced at the turn
limit, an invalid report is sent back with the reason (at most 3 invalid replies, then a fallback report),
tool results are shown as "Evidence <id>: <json>" truncated at 12,000 characters.
"""
import json
import uuid
from dataclasses import dataclass, field

from monitoring_agent.core import report as reports
from monitoring_agent.tools import schemas
from monitoring_agent.tools.sql_policy import lexical_problem

TOOL_RESULT_MAX_CHARS = 12000
INVALID_REPLY_ATTEMPTS = 3


@dataclass
class ToolCall:
    evidence_id: str
    name: str
    args: dict


@dataclass
class Rejected:
    """A SQL statement rejected before execution (already answered inside the session)."""
    evidence_id: str
    sql: str
    reason: str


@dataclass
class Final:
    report: dict
    completeness: str


@dataclass
class Usage:
    model_calls: int = 0
    input_tokens: int = 0
    cached_input_tokens: int = 0
    output_tokens: int = 0
    reasoning_tokens: int = 0
    sql_executed: int = 0
    sql_rejected: int = 0
    report_rejected: int = 0
    calls: list = field(default_factory=list)

    def add(self, usage):
        self.model_calls += 1
        for key in ("input_tokens", "cached_input_tokens", "output_tokens", "reasoning_tokens"):
            setattr(self, key, getattr(self, key) + (usage.get(key) or 0))
        self.calls.append(usage)


def _assistant_turn(message, calls):
    turn = {"role": "assistant", "content": message.get("content"), "tool_calls": calls}
    if message.get("_responses_output"):
        turn["_responses_output"] = message["_responses_output"]  # replayed to the Responses API
    return turn


class Session:
    """next_action() -> ToolCall | Final; after a ToolCall the caller runs it and calls receive().
    Rejected SQL is answered inside the session and reported through on_reject(Rejected, turn)."""

    def __init__(self, *, system, user, complete, max_turns, sql_check=None, on_reject=None, tools=None):
        # Same tool order as the measured run (passthrough tools, then execute_sql, then submit); submit is last.
        offered = list(tools) if tools is not None else [schemas.HELP, schemas.EXECUTE_SQL]
        self.tools = offered + [reports.SUBMIT_TOOL]
        self.allowed = {t["function"]["name"] for t in self.tools}
        self.messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        self.complete = complete
        self.budget = max_turns
        self.sql_check = sql_check  # extra check after the lexical guard (PostgreSQL 18 parser policy)
        self.on_reject = on_reject
        self.turns = 0
        self.pending = None
        self.issued = set()  # evidence ids shown to the model; a report's refs must be among them
        self.usage = Usage()
        self.rejected_reports = []

    def next_action(self):
        if self.pending is not None:
            raise ValueError("A tool result is still pending")
        invalid = 0
        while invalid < INVALID_REPLY_ATTEMPTS:
            # A rejected SQL statement costs one of our turns, so this loop always ends.
            force_submit = self.turns >= self.budget
            toolset = [self.tools[-1]] if force_submit else self.tools
            message, usage = self.complete(self.messages, toolset, force_submit)
            if usage:
                self.usage.add(usage)
            calls = message.get("tool_calls") or []
            if len(calls) != 1:
                invalid += 1
                continue
            call = calls[0]
            name = call["function"]["name"]
            try:
                args = json.loads(call["function"]["arguments"])
            except (ValueError, TypeError):
                invalid += 1
                continue
            if not isinstance(args, dict) or name not in self.allowed:
                invalid += 1
                continue
            if name == "submit":
                report, problem = reports.validate_submission(args.get("report"), issued_ids=self.issued)
                if problem:
                    # The model sees why its report was rejected and may fix it.
                    invalid += 1
                    self.usage.report_rejected += 1
                    self.rejected_reports.append(problem)
                    self.messages.append(_assistant_turn(message, calls))
                    self.messages.append({"role": "tool", "tool_call_id": call["id"],
                                          "content": f"Report rejected, not submitted: {problem}. Fix it and call submit again."})
                    continue
                self.messages.append(_assistant_turn(message, calls))
                return Final(report, "turn_limit" if force_submit else "complete")
            if force_submit:
                invalid += 1
                continue
            self.messages.append(_assistant_turn(message, calls))
            evidence_id = uuid.uuid4().hex
            if name == "execute_sql":
                sql = args.get("sql_query")
                problem = lexical_problem(sql) or (self.sql_check(sql) if self.sql_check else None)
                if problem:
                    self.messages.append({"role": "tool", "tool_call_id": call["id"],
                                          "content": f"Rejected by the read-only policy, not executed: {problem}"})
                    self.usage.sql_rejected += 1
                    self.turns += 1
                    if self.on_reject:
                        self.on_reject(Rejected(evidence_id, sql if isinstance(sql, str) else "", problem), self.turns)
                    continue  # as measured: the same next_action call goes on (invalid count kept)
            self.pending = (evidence_id, call["id"])
            self.turns += 1
            return ToolCall(evidence_id, name, args)
        return Final(reports.fallback_report("The model did not submit a valid report after "
                                             f"{INVALID_REPLY_ATTEMPTS} attempts."),
                     "turn_limit" if self.turns >= self.budget else "complete")

    def receive(self, evidence_id, result):
        if self.pending is None or evidence_id != self.pending[0]:
            raise ValueError("Unexpected tool result")
        content = json.dumps(result, ensure_ascii=False, default=str)
        if len(content) > TOOL_RESULT_MAX_CHARS:
            content = content[:TOOL_RESULT_MAX_CHARS] + "\n[Tool result truncated]"
        self.messages.append({"role": "tool", "tool_call_id": self.pending[1],
                              "content": f"Evidence {evidence_id}: {content}"})
        self.issued.add(evidence_id)
        self.pending = None
