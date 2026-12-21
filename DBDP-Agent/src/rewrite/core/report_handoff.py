"""Structured evidence packet for a future report writer, not a report-agent call.

Build from domain records captured before legacy prose rendering. The legacy report
is retained for compatibility; its ambiguous unverified/tables fields are not the
downstream contract. Raw internal evidence requires sanitization before any LLM.
"""
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any
from uuid import uuid4

from pydantic import AwareDatetime, TypeAdapter, ValidationError

from rewrite.core.models import (
    CaseMatch, Check, Inspection, ReportCheck, ReportCorrelation, ReportDecision,
    ReportDependencyError, ReportEvidence, ReportHandoff, ReportLimitation,
    ReportMissingField, ReportPerformance, ReportQuery, ReportVerification, SchemaSnapshot,
)
from rewrite.input.handoff import MonitoringHandoff, select_parameters
from rewrite.tools.sql import parameter_count, request_hash


@dataclass
class ReportContext:
    inspection: Inspection | None = None
    schema: SchemaSnapshot | None = None
    context_checks: list[Check] = field(default_factory=list)
    verification_checks: list[Check] = field(default_factory=list)
    case_matches: list[CaseMatch] = field(default_factory=list)
    errors: list[dict[str, Any]] = field(default_factory=list)
    supplements: list[dict[str, Any]] = field(default_factory=list)
    early_limitations: list[str] = field(default_factory=list)


def _timestamp(value):
    if value is None:
        return None
    try:
        return TypeAdapter(AwareDatetime).validate_python(value)
    except ValidationError:
        return None


def _items(value):
    return value if isinstance(value, list) else []


def attach_report_handoff(result, request):
    context = result._report_context or ReportContext()
    evidence, references = [], {}

    def add(kind, source_ref, at, time_basis, data, validated=None, aliases=()):
        local_id = f"e{len(evidence) + 1}"
        evidence.append(ReportEvidence(id=local_id, kind=kind, source_ref=source_ref,
            observed_at=_timestamp(at), time_basis=time_basis,
            validated_for_request=validated, data=data))
        for reference in ([source_ref] if source_ref else []) + list(aliases):
            if reference:
                references.setdefault(reference, []).append(local_id)
        return local_id

    limitations, missing = [], []
    if isinstance(request, MonitoringHandoff):
        parameters, _ = select_parameters(request)
        count = request.query.param_count
        sources = [("monitoring", request.diagnosis_id, request.created_at,
                    request.model_dump(mode="json", by_alias=True, exclude_unset=True), "handoff_creation")]
    else:
        reports = request.reports if hasattr(request, "reports") else [request]
        current = reports[0]
        parameters = current.parameters
        count = parameter_count(current.sql)
        sources = [(r.source, r.report_id, r.observed_at, r.model_dump(mode="json"), "report_observation")
                   for r in reports]
    for source, report_id, at, raw, time_basis in sources:
        parent = add("upstream_report", f"{source}:{report_id}", at, time_basis, raw,
                     aliases=[report_id])
        body = raw if isinstance(request, MonitoringHandoff) else raw["report"]
        for item in _items(body.get("evidence")):
            if isinstance(item, dict):
                ref = item.get("id") or item.get("ref")
                add("upstream_evidence", f"{source}:{report_id}:{ref}" if ref else None,
                    item.get("observed_at"), "unknown", item, aliases=[ref] if isinstance(ref, str) else [])
        for item in _items(body.get("unverified")):
            if isinstance(item, str):
                limitations.append(ReportLimitation(source="upstream", message=item, evidence_ids=[parent]))
        for item in _items(body.get("missing")):
            if isinstance(item, dict) and isinstance(item.get("field"), str) and isinstance(item.get("reason"), str):
                missing.append(ReportMissingField(field=item["field"], reason=item["reason"], evidence_ids=[parent]))
    for message in context.early_limitations:
        limitations.append(ReportLimitation(source="rewrite", message=message))

    if context.inspection:
        inspection = context.inspection
        identity_checks = [c for c in context.context_checks if c.name in {"inspection_identity", "fresh_inspection"}]
        validated = (len(identity_checks) == 2 and all(c.status == "pass" for c in identity_checks)
                     if inspection.origin == "live" else None)
        add("inspection", inspection.snapshot_id, inspection.observed_at,
            {"live": "tool_observation", "handoff": "handoff_creation", "query_check": "report_observation"}[inspection.origin],
            inspection.model_dump(mode="json"), validated)
    if context.schema:
        schema = context.schema
        add("schema", schema.schema_revision, schema.observed_at,
            "tool_observation" if schema.origin == "live" else
            "handoff_creation" if isinstance(request, MonitoringHandoff) else "report_observation",
            schema.model_dump(mode="json"))
    known_cases = set()
    for match in context.case_matches:
        case = match.case
        known_cases.add(case.case_id)
        # Original case binding values are unnecessary for report composition.
        add("case", case.case_id, case.approved_at, "case_approval",
            {"retrieval_score": match.score,
             "case": case.model_dump(mode="json", exclude={"original_parameters"})})
    for assessment in result.assessments:
        if assessment.case_id not in known_cases:
            add("case", assessment.case_id, None, "unknown", {"assessment": assessment.model_dump(mode="json")})

    response = result.verification
    identity_checks = [c for c in context.verification_checks
                       if c.name in {"verification_identity", "verification_freshness"}]
    response_valid = len(identity_checks) == 2 and all(c.status == "pass" for c in identity_checks)
    validation_ref = None
    if response:
        validation_ref = add("verification", response.evidence_id, response.observed_at,
                             "verification_observation", response.model_dump(mode="json"), response_valid)
    for index, item in enumerate(context.supplements):
        add("supplement", f"supplement:{index + 1}", item.get("observed_at"), "tool_observation", item)

    checks = []

    def scoped(scope, items, case_id=None):
        for item in items:
            resolved, unresolved = [], []
            for ref in item.evidence:
                candidates = references.get(ref, [])
                preferred_kind = "case" if ref == case_id else "verification" if scope == "verification" else None
                if preferred_kind:
                    candidates = [eid for eid in candidates if next(e for e in evidence if e.id == eid).kind == preferred_kind]
                candidates = list(dict.fromkeys(candidates))
                if len(candidates) == 1:
                    resolved.extend(candidates)
                else:
                    unresolved.append(ref)
            checks.append(ReportCheck(scope=scope, case_id=case_id, check=item,
                evidence_ids=list(dict.fromkeys(resolved)), unresolved_refs=unresolved))

    scoped("context", context.context_checks)
    for assessment in result.assessments:
        scoped("case", assessment.checks, assessment.case_id)
    scoped("verification", context.verification_checks)

    if response is None:
        verifier_errors = [e for e in context.errors if e.get("dependency") == "verifier"]
        outcome = ("rejected_response" if result.reason_code == "CANDIDATE_REJECTED"
                   and any(e.get("kind") == "invalid_response" for e in verifier_errors) else
                   "unavailable" if verifier_errors else "not_run")
    elif not response_valid:
        outcome = "rejected_response"
    elif response.method == "not_run":
        outcome = "not_run"
    elif response.semantics in {"failed", "unknown"}:
        outcome = response.semantics
    else:
        outcome = "passed" if result.verification_level != "not_run" else "rejected_response"
    accepted = outcome == "passed" and response.performance != "not_run"
    scope = "current_dataset" if result.verification_level == "result_compared" else (
        "external_proof" if result.verification_level == "proven" else None)
    parameter_state = "not_required" if count == 0 else "provided" if parameters is not None else "missing"
    digest = request_hash(result.target_id, result.original_sql, parameters) if result.original_sql and parameters is not None else None
    result.report_handoff = ReportHandoff(
        handoff_id="rw_" + uuid4().hex, created_at=datetime.now(timezone.utc),
        correlation=ReportCorrelation(target_id=result.target_id, client_ref=result.client_ref,
            diagnosis_id=result.diagnosis_id, queryid=result.queryid, source_handoff_version=result.handoff_version),
        query=ReportQuery(original_sql=result.original_sql, parameters=parameters,
                         parameter_state=parameter_state, request_hash=digest),
        decision=ReportDecision(status=result.status, reason_code=result.reason_code,
                                selected_case_id=result.candidate.case_id if result.candidate else None),
        candidate=result.candidate, candidate_reason_source="model_proposal" if result.candidate else None,
        assessments=result.assessments, checks=checks, evidence=evidence, missing=missing,
        limitations=limitations,
        dependency_errors=[ReportDependencyError(dependency=e["dependency"], message=e["message"],
                                                kind=e.get("kind")) for e in context.errors],
        verification=ReportVerification(level=result.verification_level, outcome=outcome,
            semantics=response.semantics if response else None, method=response.method if response else None,
            scope=scope, evidence_id=validation_ref),
        performance=ReportPerformance(status=response.performance if accepted else "not_run", accepted=accepted,
            original_ms=response.original_ms if accepted and response.performance == "measured" else None,
            candidate_ms=response.candidate_ms if accepted and response.performance == "measured" else None,
            evidence_id=validation_ref if accepted else None),
        suggested_actions=list(result.report.get("suggested_actions", [])),
    )
    return result
