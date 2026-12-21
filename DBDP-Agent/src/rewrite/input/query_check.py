"""Consume Query Check's rewrite_request; reuse plans and fetch only absent schema.

The producer includes table references but not necessarily complete column/index
metadata. Never promote those references or model claims to verified constraints.
"""
import math
from datetime import datetime, timezone

from pydantic import ValidationError

from rewrite.core.models import Inspection, Relation, SchemaSnapshot
from rewrite.input.handoff import Plan, postgres_plan
from rewrite.tools.clients import DependencyError
from rewrite.tools.sql import RewriteInputError, keywords, request_hash


def _object(value):
    return value if isinstance(value, dict) else {}


def preflight(request):
    """Honor producer routing before any new observation, retrieval or generation.

    Older report envelopes without conclusion remain supported. Explicit routing
    and contradictory request identity are never ignored, even without a plan.
    """
    from rewrite.core.handoff import NON_REWRITE
    for upstream in request.reports:
        if upstream.source != "query_check":
            continue
        report = upstream.report
        if (not isinstance(report.get("sql", upstream.sql), str)
                or not isinstance(report.get("target_id", upstream.target_id), str)
                or not isinstance(report.get("parameters", upstream.parameters), dict)):
            raise RewriteInputError("query_check report SQL, target and parameters must match its envelope")
        if request_hash(report.get("target_id", upstream.target_id), report.get("sql", upstream.sql),
                        report.get("parameters", upstream.parameters)) != request_hash(
                            upstream.target_id, upstream.sql, upstream.parameters):
            raise RewriteInputError("query_check report SQL, target and parameters must match its envelope")
        observations = _object(report.get("observations"))
        conflicts = observations.get("select_lock_conflicts")
        if ((type(conflicts) in (int, float) and conflicts > 0)
                or _object(report.get("operational_risk")).get("status") == "conflict_observed"):
            return "OPERATIONAL_CAUSE", "Query Check가 잠금 충돌을 보고해 SQL 재작성을 보류했습니다."
        conclusion = report.get("conclusion")
        if conclusion is not None and conclusion != "rewrite_recommended":
            return ("OPERATIONAL_CAUSE" if conclusion == "ops_action" else "INSUFFICIENT_EVIDENCE",
                    f"Query Check 결론이 재작성 권고가 아닙니다 ({conclusion}).")
        target = _object(report.get("tuning_target"))
        if isinstance(target.get("issue"), str) and target["issue"] in NON_REWRITE:
            return "OPERATIONAL_CAUSE", NON_REWRITE[target["issue"]]
        if target.get("needed") is False:
            return "INSUFFICIENT_EVIDENCE", "Query Check가 SQL 변경 필요성을 확인하지 못했습니다."
        cost = _object(report.get("query_cost"))
        if cost and cost.get("status") not in ("measured_high", "potentially_high"):
            return "INSUFFICIENT_EVIDENCE", "Query Check의 비용 판단이 재작성 권고 조건을 충족하지 않습니다."
        if conclusion == "rewrite_recommended":
            estimated = _object(_object(report.get("plans")).get("estimated")).get("summary")
            if not isinstance(estimated, dict) or estimated.get("status", "success") != "success":
                return "INSUFFICIENT_EVIDENCE", "Query Check 인계에 성공한 예상 계획 요약이 없습니다."
    return None


def _has_plan(report):
    return any(isinstance(p, dict) and isinstance(p.get("summary"), dict)
               for p in _object(report.get("plans")).values())


def has_reusable_plan(request):
    return any(r.source == "query_check" and _has_plan(r.report) for r in request.reports)


def reuse_context(request, knowledge, max_schema_age_seconds=86400):
    from rewrite.core.policy import schema_is_fresh
    upstream = next(r for r in request.reports if r.source == "query_check" and _has_plan(r.report))
    report = upstream.report
    errors = []
    schema = None
    supplied = report.get("schema")
    if isinstance(supplied, dict):
        try:
            schema = SchemaSnapshot.model_validate({"target_id": upstream.target_id,
                "schema_revision": None, "observed_at": upstream.observed_at, **supplied, "origin": "upstream"})
        except ValidationError:
            errors.append({"dependency": "query_check_schema", "message": "보고서의 전체 스키마 형식을 확인하지 못함"})
    if schema is None or not schema_is_fresh(schema, datetime.now(timezone.utc), max_schema_age_seconds):
        try:
            schema = knowledge.schemas({"target_id": upstream.target_id, "keywords": keywords(upstream.sql),
                                         "relations": [], "schema_revision": None})
        except DependencyError as exc:
            errors.append({"dependency": exc.dependency, "message": str(exc)})
            return None, None, errors
    if not schema.tables or schema.target_id != upstream.target_id:
        errors.append({"dependency": "schema_store", "message": "보고서 대상과 일치하는 스키마를 확보하지 못함"})
        return None, schema, errors
    plans, metrics = {}, {}
    for mode in ("estimated", "measured"):
        item = report["plans"].get(mode)
        if not isinstance(item, dict) or not isinstance(item.get("summary"), dict):
            continue
        summary = item["summary"]
        if (summary.get("status", "success") != "success" or summary.get("generic_plan") not in (None, False)
                or summary.get("parameters") not in (None, "bound", "none")
                or (summary.get("parameters") == "none" and upstream.parameters)
                or (summary.get("parameters") == "bound" and not upstream.parameters)):
            errors.append({"dependency": "query_check_plan", "message": "계획 성공·실제 바인딩 상태를 확인하지 못함"})
            continue
        if summary.get("mode") not in (None, mode):
            errors.append({"dependency": "query_check_plan", "message": "실행계획의 측정 분류가 일치하지 않음"})
            continue
        nodes = summary.get("nodes", [])
        if not isinstance(nodes, list):
            errors.append({"dependency": "query_check_plan", "message": "계획 nodes는 배열이어야 함"})
            continue
        if nodes:
            try:
                compact = Plan.model_validate({"mode": mode, "generic_plan": False, "params_used": None,
                    "source": "agent", "evidence_id": upstream.report_id, **summary})
                plans[mode] = {**postgres_plan(compact), "Summary": summary}
            except ValidationError:
                errors.append({"dependency": "query_check_plan", "message": "계획 노드 형식을 확인하지 못함"})
                continue
        else:
            # No imaginary nodes or costs. Keep a summary-only plan as evidence.
            plans[mode] = {"Summary": summary}
        for key in ("execution_ms", "planning_ms"):
            if mode == "measured" and type(summary.get(key)) in (int, float):
                metrics[f"query_check.{mode}.{key}"] = summary[key]
        for node in nodes:
            if not isinstance(node, dict):
                continue
            for key, value in node.items():
                if (type(value) in (int, float) and math.isfinite(value)
                        and key not in {"id", "parent", "depth"}
                        and (mode == "measured" or key in {"est_rows", "total_cost", "workers_planned"})):
                    metrics[f"query_check.{mode}.node.{node['id']}.{key}"] = value
    if not plans or (report.get("conclusion") == "rewrite_recommended" and "estimated" not in plans):
        return None, schema, errors
    for name, source in (("observations", _object(report.get("observations"))),
                         ("cost", _object(_object(report.get("query_cost")).get("basis")))):
        for key, value in source.items():
            if type(value) in (int, float) and math.isfinite(value):
                metrics[f"query_check.{name}.{key}"] = value
    identity = request_hash(upstream.target_id, upstream.sql, upstream.parameters)
    relations = [Relation(schema_name=t.schema_name, table=t.table) for t in schema.tables]
    observation = _object(report.get("plan_identity"))
    version = report.get("server_version")
    bound = None
    if "estimated" in plans and observation.get("request_hash") == identity:
        if isinstance(observation.get("server_version"), str) and observation["server_version"].strip():
            version = observation["server_version"]
        observed_relations = observation.get("relations")
        if isinstance(observed_relations, list) and observed_relations:
            try:
                verified_relations = [Relation.model_validate(item) for item in observed_relations]
                bound = ({r.key() for r in verified_relations} == {r.key() for r in relations}
                         and len(verified_relations) == len(relations))
                relations = verified_relations
            except ValidationError:
                errors.append({"dependency": "query_check_plan", "message": "계획의 참조 객체 형식을 확인하지 못함"})
    issue = _object(report.get("tuning_target")).get("issue")
    risk = _object(report.get("operational_risk")).get("status")
    inspection = Inspection(target_id=upstream.target_id,
        request_hash=identity,
        snapshot_id="query_check:" + upstream.report_id, observed_at=upstream.observed_at,
        schema_revision=schema.schema_revision, db_version=version, bindings_verified=bound,
        relations=relations,
        estimated_plan=plans.get("estimated", {}), measured_plan=plans.get("measured"), metrics=metrics,
        bottlenecks=[issue] if issue else [], primary_wait="lock" if risk == "conflict_observed" else "query",
        origin="query_check")
    return inspection, schema, errors
