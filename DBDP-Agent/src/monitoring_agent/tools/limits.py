"""How much of one tool result the model sees.

The session cuts every tool result at TOOL_RESULT_MAX_CHARS characters of its JSON text (core/session.py, the
measured agent's limit). The service tools size their own results to that budget so the cut never removes the
newest log lines or the truncation notes; execute_sql keeps the measured behaviour (32 KiB, then the cut).
"""
import json

MODEL_RESULT_MAX_CHARS = 12000  # same value as core.session.TOOL_RESULT_MAX_CHARS (tests/test_session.py checks)


def json_chars(result):
    """Length of the text the session shows the model for this result."""
    return len(json.dumps(result, ensure_ascii=False, default=str))
