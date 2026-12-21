from datetime import datetime, timezone

from monitoring_agent.input.alerts import render_alertmanager

ALERT = {
    "status": "firing",
    "labels": {"alertname": "PostgresqlTooManyLocksAcquired", "severity": "critical",
               "instance": "pg-primary:9187", "datname": "testdb", "team": "payments"},
    "annotations": {"summary": "Lock count above 20% of the lock table", "value": "0.27",
                    "description": "Increase max_locks_per_transaction", "runbook_url": "https://runbooks/locks"},
    "startsAt": "2026-11-23T02:31:10Z",
    "endsAt": "0001-01-01T00:00:00Z",
    "generatorURL": "http://prometheus:9090/graph?g0.expr=pg_locks_count+%3E+0.2&g0.tab=1",
}


def test_render_shows_observations_and_hides_advice():
    text = render_alertmanager([ALERT], datetime(2026, 11, 23, 2, 35, 0, tzinfo=timezone.utc))
    assert "PostgresqlTooManyLocksAcquired (severity critical)" in text
    assert "instance=pg-primary:9187, datname=testdb" in text
    assert "current value 0.27" in text
    assert "3m50s before the diagnosis started" in text
    assert "rule expression: pg_locks_count > 0.2" in text
    assert "max_locks_per_transaction" not in text and "runbook" not in text and "team" not in text


def test_several_alerts_one_line_each():
    other = {**ALERT, "labels": {**ALERT["labels"], "alertname": "PostgresqlSlowQueries"}}
    text = render_alertmanager([ALERT, other], datetime(2026, 11, 23, 2, 35, tzinfo=timezone.utc))
    assert text.count("\n- ") == 2
