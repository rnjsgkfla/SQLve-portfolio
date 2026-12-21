"""Reuse monitoring evidence first; complete only prerequisites of viable cases."""
import json
import os
from datetime import datetime, timezone

from rewrite.core import policy
from rewrite.core.models import (Column, Inspection, Relation, RewriteRequest, RewriteResult,
                                SchemaSnapshot, TableSchema, UpstreamReport)
from rewrite.core.diagnostics import CandidateDiagnostics
from rewrite.core.report import REASONS, build_result
from rewrite.input.handoff import Plan, metrics, postgres_plan, qualified_name, select_parameters
from rewrite.tools.clients import DependencyError
from rewrite.tools.sql import request_hash, validate_parameters, validate_select

NON_REWRITE = {
    "stale_statistics": "통계 최신성과 ANALYZE 필요성을 검토하세요. 이 에이전트는 ANALYZE를 실행하지 않습니다.",
    "missing_index": "인덱스 추가·변경과 워크로드 영향을 DBA가 검토하세요. SQL 재작성을 우선하지 않습니다.",
    "plan_regression": "기존 계획과 통계·설정 변화를 비교해 복구 방안을 검토하세요.",
    "other": "원인을 더 구체화한 후 SQL 재작성 필요성을 판단하세요.",
}


def dump(handoff):
    """The handoff as Rewrite has always used it: without the attached diagnosis, which is for the report only."""
    return handoff.model_dump(mode="json", by_alias=True, exclude_unset=True, exclude={"diagnosis"})


def decorate(result, handoff, *, sample=None):
    result.diagnosis_id = handoff.diagnosis_id
    result.queryid = handoff.query.queryid
    result.handoff_version = handoff.handoff_version
    result.report.update({
        "handoff": dump(handoff),
        "diagnosis": {"issue": handoff.issue, "confidence": handoff.confidence,
                      "reason": handoff.reason, "source": "monitoring_handoff"},
        "missing": [m.model_dump() for m in handoff.missing],
        "upstream_unverified": handoff.unverified,
        "selected_parameter_sample": sample.model_dump(mode="json", exclude_unset=True) if sample else None,
        "runtime_stats_scope": "cumulative_since_stats_since",
        "handoff_created_at_is_measurement_time": False,
        "operating_policy": {"environment": handoff.target.environment,
            "allow_explain_analyze": handoff.target.allow_explain_analyze,
            "execute": False},
    })
    if handoff.issue in NON_REWRITE:
        result.report["suggested_actions"].insert(0, NON_REWRITE[handoff.issue])
    return result


def early_report(handoff, code, explanation):
    from rewrite.core.report_handoff import ReportContext
    result = RewriteResult(status="report_only", reason_code=code,
        client_ref=handoff.diagnosis_id, target_id=handoff.target.target_id,
        original_sql=handoff.query.query_text, report={
            "candidate_diagnostics": CandidateDiagnostics().summary(),
            "headline": REASONS[code], "evidence": [e.model_dump() for e in handoff.evidence],
            "unverified": [explanation], "suggested_actions": [explanation],
            "performance": "not_run", "dependency_errors": [],
            "tables": handoff.schema_info.model_dump()["tables"] if handoff.schema_info else [],
            "plan": handoff.plan.model_dump(mode="json") if handoff.plan else None,
        })
    result._report_context = ReportContext(early_limitations=[explanation])
    return decorate(result, handoff)


def contexts(handoff, request):
    current = request.reports[0]
    tables = []
    if handoff.schema_info:
        for table in handoff.schema_info.tables:
            namespace, name = qualified_name(table.name)
            tables.append(TableSchema(schema_name=namespace, table=name,
                columns=[Column(name=c.name, data_type=c.type, nullable=None) for c in table.columns_used],
                unique_keys=None, indexes=[index.definition for index in table.indexes]))
    schema = SchemaSnapshot(target_id=current.target_id, schema_revision=None,
                            observed_at=handoff.created_at, tables=tables, origin="upstream")
    relations = [Relation(schema_name=t.schema_name, table=t.table) for t in tables]
    # No tables were inferred if schema is absent. Completion must resolve them.
    if not relations:
        return None, schema
    plan = postgres_plan(handoff.plan)
    inspection = Inspection(target_id=current.target_id,
        request_hash=request_hash(current.target_id, current.sql, current.parameters),
        snapshot_id="handoff:" + handoff.diagnosis_id + ":" + handoff.query.queryid,
        observed_at=handoff.created_at, schema_revision=None, db_version=handoff.target.server_version,
        bindings_verified=None, relations=relations, estimated_plan=plan if not handoff.plan or handoff.plan.mode == "estimated" else {},
        measured_plan=plan if handoff.plan and handoff.plan.mode == "measured" else None,
        metrics=metrics(handoff), bottlenecks=[handoff.issue], primary_wait="query", origin="handoff")
    return inspection, schema


def run_handoff(session, handoff, *, deadline=None):
    now = datetime.now(timezone.utc)
    sql = handoff.query.query_text
    if sql is None or not sql.strip():
        return early_report(handoff, "INSUFFICIENT_EVIDENCE", "원본 query_text가 없어 SQL 재작성을 보류했습니다.")
    validate_select(sql)
    if handoff.issue in NON_REWRITE:
        return early_report(handoff, "OPERATIONAL_CAUSE", NON_REWRITE[handoff.issue])
    if not policy.fresh(handoff.created_at, now, session.settings.max_handoff_age_seconds):
        return early_report(handoff, "INSUFFICIENT_EVIDENCE",
                            "인계 객체의 유효 시간이 지났습니다. 재조사 없이 기존 자료를 보존해 보고합니다.")
    parameters, sample = select_parameters(handoff)
    if parameters is None:
        return early_report(handoff, "INSUFFICIENT_EVIDENCE",
            "실제로 관측한 파라미터 표본이 없거나 계획의 params_used와 일치하지 않습니다. 값을 추측하지 않습니다.")
    validate_parameters(sql, parameters)
    request = RewriteRequest(client_ref=handoff.diagnosis_id, reports=[UpstreamReport(
        source="monitoring", report_id=handoff.diagnosis_id, target_id=handoff.target.target_id,
        observed_at=handoff.created_at, sql=sql, parameters=parameters, report=dump(handoff))])
    inspection, schema = contexts(handoff, request)
    if (inspection and handoff.runtime_stats and not policy.fresh(
            handoff.runtime_stats.observed_at, now, session.settings.max_evidence_age_seconds)):
        inspection = inspection.model_copy(update={"metrics": {
            key: value for key, value in inspection.metrics.items() if not key.startswith("runtime.")}})
    errors, assessments, supplementary_evidence = [], [], []
    search = None

    def finish(code, **extra):
        if os.getenv("REWRITE_BGE_REPORT_DIR"):
            from case_store.candidate_shadow import capture
            capture(request, inspection, schema, search)
        result = build_result(request, code, inspection=inspection, schema=schema,
                              assessments=assessments, errors=errors,
                              case_matches=search.matches if search else (), **extra)
        result.report["supplementary_evidence"] = supplementary_evidence
        result._report_context.supplements = list(supplementary_evidence)
        return decorate(result, handoff, sample=sample)

    try:
        vector = session.model.embed(json.dumps({"query": handoff.query.model_dump(mode="json"),
            "issue": handoff.issue, "reason": handoff.reason,
            "evidence": [e.model_dump() for e in handoff.evidence]}, ensure_ascii=False))
        search = session.knowledge.search({"target_id": handoff.target.target_id, "vector": vector,
            "embedding_model": session.settings.embedding_model, "dimensions": len(vector),
            "top_k": session.settings.top_k, "approval_status": "approved"})
        if (search.embedding_model != session.settings.embedding_model
                or search.dimensions != session.settings.embedding_dimensions
                or len({m.case.case_id for m in search.matches}) != len(search.matches)):
            raise DependencyError("case_store", "case_store: incompatible index or duplicate cases")
    except DependencyError as exc:
        errors.append({"dependency": exc.dependency, "message": str(exc)})
        return finish("RETRIEVAL_UNAVAILABLE")
    search.matches = policy.search_window(search.matches, session.settings.top_k)
    if not search.matches:
        return finish("NO_RELEVANT_CASE")
    # MCP-bound deployments use the latest backend snapshot for the actual referenced tables.
    if inspection is None or getattr(session.tools, "session_bound", False):
        from rewrite.tools.sql import keywords
        handoff_schema = schema
        try:
            schema = session.knowledge.schemas({"target_id": handoff.target.target_id,
                "keywords": [] if inspection else keywords(sql),
                "relations": [relation.model_dump() for relation in inspection.relations] if inspection else [],
                "schema_revision": None})
        except DependencyError as exc:
            errors.append({"dependency": exc.dependency, "message": str(exc)})
            return finish("RETRIEVAL_UNAVAILABLE")
        if not schema.tables or schema.target_id != handoff.target.target_id:
            return finish("INSUFFICIENT_EVIDENCE")
        if schema.freshness == "stale":
            return finish("INSUFFICIENT_EVIDENCE", context_checks=[
                policy.check("fresh_schema", False, "스키마 수집 실패로 이전 수집본을 반환함")])
        if inspection is not None:
            tables = {table.key(): table for table in schema.tables}
            for observed in handoff_schema.tables:
                table = tables.get(observed.key())
                columns = {column.name: column.data_type for column in table.columns} if table else {}
                if table is None or any(columns.get(column.name) != column.data_type for column in observed.columns):
                    return finish("INSUFFICIENT_EVIDENCE")
            inspection = inspection.model_copy(update={"schema_revision": schema.schema_revision})
        else:
            inspection = Inspection(target_id=handoff.target.target_id,
                request_hash=request_hash(handoff.target.target_id, sql, parameters),
                snapshot_id="handoff:" + handoff.diagnosis_id + ":" + handoff.query.queryid,
                observed_at=handoff.created_at, schema_revision=schema.schema_revision,
                db_version=handoff.target.server_version, bindings_verified=None,
                relations=[Relation(schema_name=t.schema_name, table=t.table) for t in schema.tables],
                estimated_plan=postgres_plan(handoff.plan) if not handoff.plan or handoff.plan.mode == "estimated" else {},
                measured_plan=postgres_plan(handoff.plan) if handoff.plan and handoff.plan.mode == "measured" else None,
                metrics=metrics(handoff), bottlenecks=[handoff.issue], primary_wait="query", origin="handoff")
    compatibility = {}
    for match in search.matches:
        assessments.append(session.assess_case(match, request, inspection, schema, errors, compatibility, search))
    viable = [match for match, assessment in zip(search.matches, assessments)
              if policy.case_eligible(assessment.checks)]
    if not viable:
        unknown_compatibility = any(
            check.name == "schema_compatibility" and check.status == "unknown"
            for assessment in assessments for check in assessment.checks)
        return finish("INSUFFICIENT_EVIDENCE" if unknown_compatibility else "CASE_NOT_APPLICABLE")
    # Only prerequisites missing from the handoff are requested, once, for viable cases.
    fields = set()
    if inspection.schema_revision is None: fields.add("schema_revision")
    if inspection.db_version is None: fields.add("db_version")
    if inspection.bindings_verified is None: fields.add("bindings_verified")
    if handoff.plan is None: fields.add("plan")
    for assessment in assessments:
        if assessment.case_id not in {m.case.case_id for m in viable}:
            continue
        for item in assessment.checks:
            if item.status == "unknown" and item.name.startswith("schema_requirement_"):
                fields.add("schema_constraints")
            if item.status == "unknown" and item.name.startswith("metric:"):
                fields.add(item.name)
    if fields:
        try:
            supplement = session.tools.complete_context({
                "target_id": handoff.target.target_id, "sql": sql, "parameters": parameters,
                "request_hash": inspection.request_hash, "snapshot_id": inspection.snapshot_id,
                "missing_fields": sorted(fields), "handoff": dump(handoff),
                "case_requirements": [m.case.model_dump(mode="json") for m in viable],
                "execute": False, "analyze": False})
            if (supplement.target_id != inspection.target_id or supplement.request_hash != inspection.request_hash
                    or supplement.snapshot_id != inspection.snapshot_id
                    or not policy.fresh(supplement.observed_at, datetime.now(timezone.utc), session.settings.max_evidence_age_seconds)):
                raise DependencyError("context", "context: stale or mismatched supplement", kind="invalid_response")
            updates = {}
            for key in ("schema_revision", "db_version", "bindings_verified"):
                value = getattr(supplement, key)
                if key in fields and value is not None:
                    updates[key] = value
            # A supplemental observation cannot overwrite a supplied metric or plan.
            extra_metrics = {k: v for k, v in supplement.metrics.items()
                             if "metric:" + k in fields and k not in inspection.metrics}
            updates["metrics"] = {**inspection.metrics, **extra_metrics}
            inspection = inspection.model_copy(update=updates)
            if "schema_revision" in updates:
                schema = schema.model_copy(update={"schema_revision": updates["schema_revision"]})
            if supplement.schema_info and "schema_constraints" in fields:
                if (supplement.schema_info.target_id != inspection.target_id
                        or supplement.schema_info.schema_revision != inspection.schema_revision
                        or {t.key() for t in supplement.schema_info.tables} != {t.key() for t in schema.tables}
                        or not policy.schema_is_fresh(supplement.schema_info, datetime.now(timezone.utc),
                                                      session.settings.max_evidence_age_seconds)):
                    raise DependencyError("context", "context: mismatched schema constraints", kind="invalid_response")
                enriched = {table.key(): table for table in supplement.schema_info.tables}
                for original in schema.tables:
                    table = enriched[original.key()]
                    columns = {column.name: column.data_type for column in table.columns}
                    if (any(columns.get(column.name) != column.data_type for column in original.columns)
                            or not set(original.indexes).issubset(table.indexes)):
                        raise DependencyError("context", "context: supplemental schema conflicts with handoff", kind="invalid_response")
                schema = supplement.schema_info
            if supplement.plan and "plan" in fields:
                plan = Plan.model_validate(supplement.plan)
                if plan.mode != "estimated" or (plan.params_used is not None and plan.params_used != list(parameters.values())):
                    raise DependencyError("context", "context: supplemental plan must be estimated for the selected bindings", kind="invalid_response")
                inspection = inspection.model_copy(update={"estimated_plan": postgres_plan(plan)})
            supplementary_evidence.append({"source": "context", "message": "누락된 적용 전제조건만 보충함",
                           "requested_fields": sorted(fields), "observed_at": supplement.observed_at.isoformat(),
                           "response": supplement.model_dump(mode="json", by_alias=True)})
        except (DependencyError, ValueError) as exc:
            errors.append({"dependency": "context", "message": str(exc) if isinstance(exc, DependencyError)
                           else "context: invalid supplemental plan"})
            if not isinstance(exc, DependencyError) or exc.kind != "unavailable":
                return finish("INSUFFICIENT_EVIDENCE")
            # Service unavailability may yield a review-only proposal. Contradictory
            # data is a hard rejection; never mask a mismatch as missing evidence.
    if not inspection.estimated_plan and inspection.measured_plan is None:
        return finish("INSUFFICIENT_EVIDENCE")
    result = session.decide(request, inspection, schema, search, errors, compatibility, deadline=deadline)
    result.report["supplementary_evidence"] = supplementary_evidence
    result._report_context.supplements = list(supplementary_evidence)
    return decorate(result, handoff, sample=sample)
