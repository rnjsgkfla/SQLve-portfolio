"""One query check conversation with the model, with tool execution left to the caller (runner.py).

Same shape as monitoring_agent.core.session.Session: next_action() returns a ToolCall to run or the Final report;
after a ToolCall the caller runs it and calls receive(). The rules match it too: one tool call per model turn, the
submit tool forced at the turn limit, an invalid report sent back with the reason, at most 3 invalid replies, then
a fallback report. What differs is the tool set (the four scoped tools, no execute_sql), the report and its checks,
and that baseline evidence is already in the first message. Messages have the shape
monitoring_agent.core.llm.ResponsesModel expects, so the same model client is used.
"""
import json
from dataclasses import dataclass

from monitoring_agent.core.session import Usage
from query_check.core import prompts
from query_check.core import report as reports
from query_check.tools import schemas

INVALID_REPLY_ATTEMPTS = 3


@dataclass
class ToolCall:
    evidence_id: str
    name: str
    args: dict


@dataclass
class Final:
    report: dict
    completeness: str


def _assistant_turn(message, calls):
    turn = {"role": "assistant", "content": message.get("content"), "tool_calls": calls}
    if message.get("_responses_output"):
        turn["_responses_output"] = message["_responses_output"]  # replayed to the Responses API
    return turn


class Session:
    def __init__(self, *, system, user, complete, max_turns, cost, issued=None, tools=None):
        """cost: the code's query_cost (report.cost_verdict) the report must agree with.
        issued: evidence id -> {"kind", "facts"} of the successful baseline results already in `user`.
        tools: the tool definitions offered (schemas.tools_for); default the four."""
        self.cost = cost
        tools = list(tools or schemas.TOOLS)
        history = any(t["function"]["name"] in schemas.HISTORY_SCOPES for t in tools)
        self.tools = tools + [reports.submit_tool(history)]
        self.names = {t["function"]["name"] for t in self.tools[:-1]}
        self.messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        self.complete = complete
        self.budget = max_turns
        self.turns = 0
        self.pending = None
        self.issued = dict(issued or {})  # only successful results can be cited
        self.usage = Usage()
        self.rejected_reports = []

    def next_action(self):
        if self.pending is not None:
            raise ValueError("A tool result is still pending")
        invalid = 0
        while invalid < INVALID_REPLY_ATTEMPTS:
            forced = self.turns >= self.budget
            message, usage = self.complete(self.messages, [self.tools[-1]] if forced else self.tools, forced)
            if usage:
                self.usage.add(usage)
            calls = message.get("tool_calls") or []
            problem = None
            if len(calls) != 1:
                problem = f"it had {len(calls)} tool calls; call exactly one tool per reply"
            else:
                call = calls[0]
                name = call["function"]["name"]
                try:
                    args = json.loads(call["function"]["arguments"] or "{}")
                except (TypeError, ValueError):
                    args = None
                if not isinstance(args, dict):
                    problem = f"the arguments of {name} are not a JSON object"
                elif name not in self.names and name != "submit":
                    problem = f"there is no tool {name}; use {', '.join(sorted(self.names))} or submit"
                elif forced and name != "submit":
                    problem = "the turn limit is reached; call submit with the report now"
            if problem:
                # The rejected reply is not kept (its tool calls get no results); the model is told why instead.
                invalid += 1
                self.messages.append({"role": "user", "content": f"Your last reply was not accepted: {problem}."})
                continue
            self.messages.append(_assistant_turn(message, calls))
            if name == "submit":
                report, problem = reports.validate(args.get("report"), self.issued, self.cost)
                if problem:
                    # The model sees why its report was rejected and may fix it.
                    invalid += 1
                    self.usage.report_rejected += 1
                    self.rejected_reports.append(problem)
                    self.messages.append({"role": "tool", "tool_call_id": call["id"],
                                          "content": f"Report rejected, not submitted: {problem}. Fix it and call submit again."})
                    continue
                return Final(report, "turn_limit" if forced else "complete")
            self.turns += 1
            evidence_id = f"r{self.turns}"
            self.pending = (evidence_id, call["id"])
            return ToolCall(evidence_id, name, args)
        # Not "complete": the judgement is missing, and the runner reports the check as failed (invalid_report).
        return Final(reports.fallback_report(f"모델이 유효한 보고서를 {INVALID_REPLY_ATTEMPTS}번 안에 내지 못함"),
                     "invalid_report")

    def receive(self, evidence_id, result):
        """result: the provider result (with its private keys); only the visible part reaches the model."""
        if self.pending is None or evidence_id != self.pending[0]:
            raise ValueError("Unexpected tool result")
        if result.get("status") == "success":
            self.issued[evidence_id] = {"kind": result.get("kind"), "facts": result.get("_facts") or {}}
        shown = {k: v for k, v in result.items() if not k.startswith("_")}
        self.messages.append({"role": "tool", "tool_call_id": self.pending[1],
                              "content": prompts.evidence_text(evidence_id, shown)})
        self.pending = None
