"""OpenAI Responses API client (reasoning models such as gpt-6.1-terra; tools need the Responses API).

Same request shape as the measured agent: stateless (store=false) with the encrypted reasoning replayed each
turn, one tool call per turn, tool_choice required (or forced submit at the turn limit).
"""
import json
import os
import time
from dataclasses import dataclass
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

TIMEOUT_SECONDS = 300
MAX_OUTPUT_TOKENS = 16000
ATTEMPTS = 3
EFFORTS = {"none", "low", "medium", "high", "xhigh"}
# USD per 1M tokens: (input, cached input, output). Used for the usage report only.
PRICES = {"gpt-6.1-terra": (1.0, 0.05, 5.0)}


class ModelError(RuntimeError):
    """The model call failed after retries (reported as error code model_error)."""


@dataclass
class ModelConfig:
    model: str = "gpt-6.1-terra"
    effort: str = "medium"
    api_key: str = ""

    @classmethod
    def from_env(cls):
        config = cls(model=os.environ.get("MONITORING_AGENT_MODEL", cls.model),
                     effort=os.environ.get("MONITORING_AGENT_REASONING_EFFORT", cls.effort),
                     api_key=os.environ.get("OPENAI_API_KEY", ""))
        if config.effort not in EFFORTS:
            raise RuntimeError(f"MONITORING_AGENT_REASONING_EFFORT must be one of {sorted(EFFORTS)}")
        return config


def _post(config, payload):
    if not config.api_key:
        raise ModelError("OPENAI_API_KEY is not set")
    request = Request("https://api.openai.com/v1/responses", data=json.dumps(payload).encode(),
                      headers={"Authorization": "Bearer " + config.api_key, "Content-Type": "application/json"})
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with urlopen(request, timeout=TIMEOUT_SECONDS) as response:
                return json.load(response)
        except HTTPError as exc:
            if not (exc.code == 429 or exc.code >= 500) or attempt == ATTEMPTS:
                raise ModelError(f"OpenAI returned HTTP {exc.code}") from exc
        except (URLError, TimeoutError) as exc:
            if attempt == ATTEMPTS:
                raise ModelError(f"OpenAI request failed: {exc}") from exc
        time.sleep(2 ** attempt)


def to_responses_input(messages):
    """Chat-style history -> Responses API input items (raw output items replayed for assistant turns)."""
    items = []
    for m in messages:
        role = m.get("role")
        if role in ("system", "user"):
            items.append({"role": role, "content": m["content"]})
        elif role == "assistant" and m.get("_responses_output"):
            items.extend(m["_responses_output"])
        elif role == "assistant":
            if m.get("content"):
                items.append({"role": "assistant", "content": m["content"]})
            for call in m.get("tool_calls") or []:
                items.append({"type": "function_call", "call_id": call["id"],
                              "name": call["function"]["name"], "arguments": call["function"]["arguments"]})
        elif role == "tool":
            items.append({"type": "function_call_output", "call_id": m["tool_call_id"], "output": m["content"]})
    return items


class ResponsesModel:
    """complete(messages, tools, forced_submit) -> (message, usage); the Session's only model dependency."""

    def __init__(self, config):
        self.config = config

    def __call__(self, messages, tools, forced_submit):
        payload = {
            "model": self.config.model,
            "input": to_responses_input(messages),
            "tools": [{"type": "function", "name": t["function"]["name"],
                       "description": t["function"].get("description", ""),
                       "parameters": t["function"].get("parameters") or {"type": "object", "properties": {}},
                       "strict": False} for t in tools],
            "tool_choice": {"type": "function", "name": "submit"} if forced_submit else "required",
            "parallel_tool_calls": False,
            "reasoning": {"effort": self.config.effort},
            "max_output_tokens": MAX_OUTPUT_TOKENS,
            "store": False,
            "include": ["reasoning.encrypted_content"],
        }
        data = _post(self.config, payload)
        output = data.get("output") or []
        calls = [{"id": o["call_id"], "type": "function",
                  "function": {"name": o["name"], "arguments": o.get("arguments") or "{}"}}
                 for o in output if o.get("type") == "function_call"]
        text = "".join(c.get("text", "") for o in output if o.get("type") == "message"
                       for c in o.get("content") or [] if c.get("type") == "output_text") or None
        usage = data.get("usage") or {}
        return ({"content": text, "tool_calls": calls, "_responses_output": output},
                {"input_tokens": usage.get("input_tokens", 0),
                 "output_tokens": usage.get("output_tokens", 0),
                 "cached_input_tokens": (usage.get("input_tokens_details") or {}).get("cached_tokens", 0),
                 "reasoning_tokens": (usage.get("output_tokens_details") or {}).get("reasoning_tokens", 0)})


def cost_usd(model, input_tokens, cached_input_tokens, output_tokens):
    price = PRICES.get(model)
    if price is None:
        return None
    pi, pc, po = price
    return round(((input_tokens - cached_input_tokens) * pi + cached_input_tokens * pc + output_tokens * po) / 1e6, 4)
