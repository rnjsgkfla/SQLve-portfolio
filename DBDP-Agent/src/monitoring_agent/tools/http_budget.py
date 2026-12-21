"""Request-local timeout limits for HTTP calls, including MCP reconnects and retries."""
from collections.abc import Callable
from contextlib import contextmanager
from contextvars import ContextVar

import httpx


_remaining = ContextVar("http_remaining", default=None)


@contextmanager
def http_budget(seconds_left: Callable[[], float]):
    token = _remaining.set(seconds_left)
    try:
        yield
    finally:
        _remaining.reset(token)


def timeout_options(client, *, cleanup=False):
    seconds_left = _remaining.get()
    if seconds_left is None:
        return {}
    remaining = seconds_left()
    if cleanup:
        # Even on expiry, give the session release a short best-effort window.
        remaining = max(0.1, remaining)
    if remaining <= 0:
        raise httpx.TimeoutException("request budget exhausted")
    # Keep any shorter pool, connect, read or write timeout on the shared client.
    limits = client.timeout.as_dict()
    bounded = {key: remaining if value is None else min(value, remaining) for key, value in limits.items()}
    return {"timeout": httpx.Timeout(**bounded)}
