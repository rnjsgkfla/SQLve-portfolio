"""Project Rewrite's accepted handoff without upgrading its decisions."""
import hashlib
import json

from rewrite.core.models import ReportHandoff, RewriteResult
from reporting.adapters import monitoring, query_check
from reporting.adapters.common import add_evidence, base, finish, remap, trace

GROUPS = {
    "APPLICABLE_CASE": "candidate", "RESULT_COMPARISON_PASSED": "candidate", "UNVERIFIED_CANDIDATE": "candidate",
    "NO_RELEVANT_CASE": "no_case", "CASE_NOT_APPLICABLE": "precondition_failed",
    "INSUFFICIENT_EVIDENCE": "insufficient_input", "OPERATIONAL_CAUSE": "operational_cause",
    "RETRIEVAL_UNAVAILABLE": "service_error", "GENERATION_FAILED": "service_error",
    "VERIFICATION_UNAVAILABLE": "service_error", "CANDIDATE_REJECTED": "candidate_rejected",
}


def approval_hash(target_id, sql, parameters):
    """Canonical v1 approval identity, distinct from Rewrite's retrieval request hash."""
    canonical = json.dumps({"version": 1, "target_id": target_id, "kind": "rewrite_sql",
        "sql": sql, "parameters": parameters}, sort_keys=True, ensure_ascii=False,
        separators=(",", ":"), allow_nan=False)
    return "sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def adapt(request):
    payload = request.payload
    if "report_handoff" in payload:
        result = RewriteResult.model_validate(payload)
        if result.report_handoff is None:
            raise ValueError("legacy Rewrite result has no report_handoff")
        packet = result.report_handoff
        if (result.status, result.reason_code, result.candidate, result.target_id, result.original_sql) != (
            packet.decision.status, packet.decision.reason_code, packet.candidate,
            packet.correlation.target_id, packet.query.original_sql):
            raise ValueError("Rewrite result disagrees with report_handoff")
    else:
        packet = ReportHandoff.model_validate(payload)
    if packet.handoff_id != request.source_id:
        raise ValueError("source_id must identify the Rewrite handoff")
    if packet.correlation.target_id != request.entry.target_id:
        raise ValueError("Rewrite target differs from report target")
    data = None
    upstream = [e for e in packet.evidence if e.kind == "upstream_report"]
    # Preserve the initiating diagnosis when available. Other upstream reports remain evidence.
    wanted = "monitoring" if request.entry.type == "incident" else "query_check"
    for evidence in upstream:
        raw = evidence.data
        diagnosis = raw.get("diagnosis") if raw.get("handoff_version") else None
        if wanted == "monitoring" and isinstance(diagnosis, dict) and isinstance(diagnosis.get("report"), dict):
            # Monitoring handoff with its diagnosis attached (it never reaches Rewrite's model or search).
            if (raw.get("target") or {}).get("target_id") != request.entry.target_id:
                raise ValueError("upstream target differs from report target")
            if raw.get("diagnosis_id") != packet.correlation.diagnosis_id:
                raise ValueError("attached diagnosis is not the one Rewrite worked from")
            queryid = (raw.get("query") or {}).get("queryid")
            tuned = ((diagnosis["report"].get("tuning_target") or {}).get("queryids")) or []
            if [str(q).strip() for q in tuned] != [queryid] or packet.correlation.queryid != queryid:
                raise ValueError("attached diagnosis is about a different query")
            original = request.model_copy(update={"source_type": "monitoring", "source_id": raw["diagnosis_id"],
                "payload": {k: diagnosis[k] for k in ("report", "route", "tool_evidence") if k in diagnosis}})
            data = monitoring.adapt(original).model_dump(mode="json")
            break
        if raw.get("source") == wanted and isinstance(raw.get("report"), dict):
            source = raw["source"]
            if raw.get("target_id") != request.entry.target_id:
                raise ValueError("upstream target differs from report target")
            if raw.get("sql") != packet.query.original_sql or raw.get("parameters") != packet.query.parameters:
                raise ValueError("upstream query differs from Rewrite input")
            for field in ("sql", "parameters", "target_id"):
                if field in raw["report"] and raw["report"][field] != raw.get(field):
                    raise ValueError("nested upstream identity disagrees with its envelope")
            required = ({"conclusion", "query_cost", "operational_risk", "tuning_need"}
                        if source == "query_check" else {"problem_class", "tuning_target", "causal_chain", "primary_cause"})
            if not required <= raw["report"].keys():
                # Older UpstreamReport permitted a headline-only report. Keep its
                # exact evidence below, but do not invent missing diagnostic axes.
                continue
            if source == "query_check":
                body = dict(raw["report"])
                for field in ("sql", "parameters", "target_id", "observed_at"):
                    body.setdefault(field, raw.get(field))
                inner = {"dba_report": body}
            else:
                from monitoring_agent.core.report import route
                inner = {"report": raw["report"], "route": route(raw["report"])}
            original = request.model_copy(update={"source_type": source, "source_id": raw["report_id"], "payload": inner})
            data = (query_check.adapt if source == "query_check" else monitoring.adapt)(original).model_dump(mode="json")
            break
    if data is None:
        data = base(request)
        raw_monitoring = next((e.data for e in upstream if e.data.get("handoff_version")), None)
        if raw_monitoring and request.entry.type == "incident":
            data["conclusion"] = {"status": "partial", "headline": raw_monitoring["reason"],
                "reason": "Only the Monitoring-to-Rewrite handoff is available; full diagnosis was not supplied."}
        else:
            headline = next((e.data["report"]["headline"] for e in upstream
                if isinstance(e.data.get("report"), dict) and e.data["report"].get("headline")), None)
            data["conclusion"] = {"status": "partial" if headline else "not_collected", "headline": headline or "Rewrite: " + packet.decision.reason_code,
                "reason": "Initiating diagnosis was not supplied; see original Rewrite evidence."}
        data["next_route"] = "tuning_agent"
        data["route_source"] = {"agent": wanted, "value": "not_supplied"}
        data["subject"] = {"kind": "query" if packet.query.original_sql else "phenomenon"}
    data["correlation"].update(diagnosis_id=packet.correlation.diagnosis_id or data["correlation"].get("diagnosis_id"),
        rewrite_handoff_id=packet.handoff_id, client_ref=packet.correlation.client_ref,
        request_hash=packet.query.request_hash)
    data["subject"]["queries"] = [{"queryid": packet.correlation.queryid, "sql": packet.query.original_sql,
        "parameters": packet.query.parameters, "parameter_state": packet.query.parameter_state}]
    prefix = f"rw:{packet.handoff_id}"
    mapping = {}
    for e in packet.evidence:
        mapping[e.id] = add_evidence(data, prefix, e.id, e.kind, e.data,
            at=e.observed_at, time_basis=e.time_basis, source_ref=e.source_ref,
            validated=e.validated_for_request)
    group = GROUPS.get(packet.decision.reason_code, "unknown")
    if packet.decision.reason_code == "CANDIDATE_REJECTED" and packet.verification.outcome == "failed":
        group = "verification_failed"
    data["rewrite"] = {"status": "ok", "decision": packet.decision.model_dump(mode="json"),
        "reason_group": group, "original_sql": packet.query.original_sql,
        "candidate": packet.candidate.model_dump(mode="json") if packet.candidate else None,
        "candidate_reason_source": packet.candidate_reason_source,
        "assessments": remap([a.model_dump(mode="json") for a in packet.assessments], mapping),
        "checks": remap([c.model_dump(mode="json") for c in packet.checks], mapping)}
    v = packet.verification
    def ref(local):
        if local is None:
            return None
        if local not in mapping:
            raise ValueError("Rewrite summary refers to missing evidence")
        return mapping[local]
    v_status = {"not_run": "not_collected", "unavailable": "failed", "rejected_response": "failed"}.get(v.outcome, "ok")
    data["verification"] = {"status": v_status, **v.model_dump(exclude={"evidence_id"}), "evidence_ref": ref(v.evidence_id)}
    p = packet.performance
    original_performance = data.get("performance", {})
    data["performance"] = {"status": "ok" if p.accepted else "not_collected",
        "measurement": p.status, "accepted": p.accepted, "original_ms": p.original_ms,
        "candidate_ms": p.candidate_ms, "evidence_ref": ref(p.evidence_id)}
    if p.status == "estimated_only":
        data["performance"]["status"] = "partial"
        data["performance"]["reason"] = "Estimated only; no measured comparison."
    if original_performance.get("original_observation") is not None:
        data["performance"]["original_observation"] = original_performance["original_observation"]
        data["performance"]["evidence_refs"] = original_performance.get("evidence_refs", [])
        if not p.accepted:
            data["performance"]["status"] = "partial"
            data["performance"]["reason"] = "Original-only observation preserved; no accepted candidate comparison."
    data["constraints"] = packet.constraints.model_dump(mode="json")
    data["unverified"].extend(remap([m.model_dump(mode="json") for m in packet.missing], mapping))
    data["unverified"].extend(remap([m.model_dump(mode="json") for m in packet.limitations], mapping))
    data["dependency_errors"].extend(e.model_dump(mode="json") for e in packet.dependency_errors)
    actions = data.get("ops_actions", {}).get("items", [])
    actions.extend({"action": text, "source": "rewrite", "performed": False} for text in packet.suggested_actions)
    data["ops_actions"] = {"status": "ok" if actions else "not_applicable", "items": actions}
    trace(data, "rewrite", payload)
    data["approval_target"] = None
    if packet.candidate:
        data["approval_target"] = {"kind": "rewrite_sql", "report_version": request.report_version,
            "target_hash": approval_hash(request.entry.target_id, packet.candidate.sql, packet.query.parameters),
            "verified": packet.decision.status == "candidate_ready"}
    return finish(data, payload, prefix)
