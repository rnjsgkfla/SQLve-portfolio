"""Alert normalization and rendering for the model (docs/api-spec.md 3.1.3).

Shown: alertname, severity, status, start time and firing duration, whitelisted target labels, summary,
current value, and the PromQL expression from generatorURL.
Hidden: description and runbook_url (interpretations and fix suggestions that can steer the agent).
"""
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlparse

TARGET_LABELS = ("instance", "datname", "relname", "schemaname", "service", "job", "cluster", "namespace")


def _parse_time(value):
    if not value or value.startswith("0001-"):
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
    except ValueError:
        return None


def _duration(seconds):
    seconds = int(max(seconds, 0))
    hours, rest = divmod(seconds, 3600)
    minutes, secs = divmod(rest, 60)
    return f"{hours}h{minutes:02d}m" if hours else f"{minutes}m{secs:02d}s"


def _expr(generator_url):
    if not generator_url:
        return None
    values = parse_qs(urlparse(generator_url).query).get("g0.expr")
    return values[0] if values else None


def normalize_alert(alert, received_at):
    labels = alert.get("labels") or {}
    annotations = alert.get("annotations") or {}
    started = _parse_time(alert.get("startsAt"))
    return {
        "alertname": labels.get("alertname", "unknown"),
        "severity": labels.get("severity"),
        "status": alert.get("status"),
        "starts_at": started.strftime("%Y-%m-%dT%H:%M:%SZ") if started else None,
        "firing_for": _duration((received_at - started).total_seconds()) if started else None,
        "labels": {k: labels[k] for k in TARGET_LABELS if k in labels},
        "summary": annotations.get("summary"),
        "value": annotations.get("value"),
        "expr": _expr(alert.get("generatorURL")),
    }


def render_alertmanager(alerts, received_at):
    """Normalized alerts as the alert text of the first user message (one line per alert)."""
    lines = []
    for item in (normalize_alert(a, received_at) for a in alerts):
        head = f"[{item['status'] or 'firing'}] {item['alertname']}"
        if item["severity"]:
            head += f" (severity {item['severity']})"
        parts = [head]
        if item["labels"]:
            parts.append(", ".join(f"{k}={v}" for k, v in item["labels"].items()))
        if item["summary"]:
            parts.append(item["summary"].strip())
        if item["value"] is not None:
            parts.append(f"current value {item['value']}")
        if item["starts_at"]:
            parts.append(f"firing since {item['starts_at']} ({item['firing_for']} before the diagnosis started)")
        if item["expr"]:
            parts.append(f"rule expression: {item['expr']}")
        lines.append("; ".join(parts) + ".")
    return lines[0] if len(lines) == 1 else "\n" + "\n".join(f"- {line}" for line in lines)


def render_user(text, sql=None, severity=None):
    out = text.strip()
    if severity:
        out += f" (reported severity {severity})"
    if sql:
        out += f"\nSQL mentioned by the user:\n{sql.strip()}"
    return out
