"""Evidence-backed DBA report assembly, separate from SQL generation."""
from rewrite.core.diagnostics import CandidateDiagnostics
from rewrite.core.models import RewriteResult


REASONS = {
    "APPLICABLE_CASE": "승인 사례의 적용 조건과 후보의 의미 보존 검증을 통과했습니다.",
    "RESULT_COMPARISON_PASSED": "현재 검증 데이터에서 원본과 후보의 결과 비교가 통과했습니다. 일반적인 동등성 증명은 아닙니다.",
    "UNVERIFIED_CANDIDATE": "DBA 검토용 후보를 생성했습니다. 미확인 적용 조건 또는 미완료 검증이 있어 검증 완료 후보가 아닙니다.",
    "NO_RELEVANT_CASE": "과거 사례 검색은 성공했지만 관련 사례가 없습니다.",
    "CASE_NOT_APPLICABLE": "관련 사례가 현재 SQL의 승인 범위 또는 적용 조건을 충족하지 못했습니다.",
    "INSUFFICIENT_EVIDENCE": "현재 상태 또는 적용 조건을 판단할 근거가 부족합니다.",
    "OPERATIONAL_CAUSE": "현재 관측은 SQL 재작성보다 운영 원인 조사가 우선임을 보여줍니다.",
    "RETRIEVAL_UNAVAILABLE": "사례·스키마 조회에 실패했습니다. 사례가 없다는 의미가 아닙니다.",
    "GENERATION_FAILED": "적용 가능한 사례를 찾았지만 유효한 SQL 후보를 생성하지 못했습니다.",
    "CANDIDATE_REJECTED": "후보 SQL의 구문·적용 범위·의미 보존 검증을 통과하지 못했습니다.",
    "VERIFICATION_UNAVAILABLE": "독립 검증 도구를 사용할 수 없어 재작성을 보류했습니다.",
}


def plan_observations(inspection):
    """Describe PostgreSQL plan evidence without treating every Seq Scan as a fault."""
    if not inspection:
        return []
    source = inspection.measured_plan or inspection.estimated_plan
    measured = inspection.measured_plan is not None
    observations = []

    def number(value):
        return type(value) in (int, float)

    def walk(node, path):
        if not isinstance(node, dict):
            return
        kind = node.get("Node Type")
        if kind:
            facts = {key: node[key] for key in ("Plan Rows", "Actual Rows", "Actual Loops", "Total Cost",
                "Actual Total Time", "Shared Read Blocks", "Shared Hit Blocks", "Temp Read Blocks",
                "Temp Written Blocks", "Rows Removed by Filter", "Hash Batches", "Sort Space Type") if key in node}
            for key in ("Handoff Node ID", "Handoff Conditions", "Handoff Total Time ms (all loops)"):
                if key in node:
                    facts[key] = node[key]
            notes = []
            if kind == "Seq Scan":
                notes.append("순차 스캔이 관측되었습니다. 선택도·테이블 크기 없이 비효율로 단정할 수 없습니다.")
            if node.get("Sort Space Type") == "Disk":
                notes.append("디스크 정렬이 관측되었습니다.")
            batches = node.get("Hash Batches")
            if number(batches) and batches > 1:
                notes.append("해시 작업이 여러 배치로 수행되었습니다.")
            estimate, actual, loops = node.get("Plan Rows"), node.get("Actual Rows"), node.get("Actual Loops")
            if measured and number(estimate) and number(actual) and number(loops) and loops > 0:
                if min(estimate, actual) > 0:
                    facts["row_estimate_factor"] = max(estimate, actual) / min(estimate, actual)
                elif max(estimate, actual) > 0:
                    notes.append("예상 행 수와 실제 행 수 중 하나가 0으로, 추정 불일치가 관측되었습니다.")
            observations.append({"ref": inspection.snapshot_id, "node_path": path,
                "mode": "measured" if measured else "estimated", "node_type": kind,
                "relation": node.get("Relation Name"), "facts": facts, "notes": notes})
        for index, child in enumerate(node.get("Plans", [])):
            walk(child, f"{path}.Plans[{index}]")

    walk(source.get("Plan", source), "Plan")
    return observations


def build_result(request, code, *, inspection=None, schema=None, context_checks=(), assessments=(),
                 candidate=None, verification=None, verification_checks=(), errors=(), candidate_status=None,
                 case_matches=(), candidates=(), diagnostics=None):
    if diagnostics is None:
        diagnostics = CandidateDiagnostics(case_matches)
        for assessment in assessments:
            diagnostics.assess(assessment)
    current = request.reports[0]
    findings = []
    for upstream in request.reports:
        findings.append({"source": "upstream_report", "ref": upstream.report_id,
                         "observed_at": upstream.observed_at.isoformat(),
                         "claim": upstream.report, "independently_verified": False})
    if inspection:
        findings.append({"source": "tool" if inspection.origin == "live" else "upstream_context", "ref": inspection.snapshot_id,
                         "observed_at": inspection.observed_at.isoformat(),
                         "bottlenecks": inspection.bottlenecks, "primary_wait": inspection.primary_wait,
                         "blocking_pids": inspection.blocking_pids, "metrics": inspection.metrics,
                         "estimated_plan": inspection.estimated_plan,
                         "measured_plan": inspection.measured_plan})
        findings[-1]["origin"] = inspection.origin
        findings[-1]["observed_at_scope"] = {"handoff": "handoff_created_at", "query_check": "query_check_report_observed_at",
                                           "live": "tool_observation"}[inspection.origin]
    all_checks = list(context_checks) + [c for a in assessments for c in a.checks] + list(verification_checks)
    unverified = [c.model_dump() for c in all_checks if c.status != "pass"]
    actions = []
    if inspection and (inspection.primary_wait == "lock" or inspection.blocking_pids):
        actions.append("차단 세션과 트랜잭션 지속 시간을 확인하고 운영 조치를 검토하세요.")
    if not candidate:
        actions.append("보류된 조건과 추가 관측 항목을 확인한 후 DBA가 개선 방법을 검토하세요.")
    else:
        actions.append("현재 요청에 대한 후보입니다. 운영 적용 전 DBA 검토와 승인 절차를 진행하세요.")
    if not verification or verification.performance != "measured":
        actions.append("실제 성능 개선은 미확인입니다. 별도 검증 환경에서 같은 파라미터로 비교하세요.")
    verified_response = (verification is not None and verification.semantics == "passed"
                         and verification_checks and all(c.status == "pass" for c in verification_checks))
    level = ("result_compared" if verification.method == "result_comparison" else "proven") if verified_response else "not_run"
    report = {
        "candidate_diagnostics": diagnostics.summary(candidates, candidate),
        "headline": REASONS[code],
        "original_sql": current.sql, "parameters": current.parameters,
        "tables": [t.model_dump() for t in schema.tables] if schema else [],
        "evidence": findings,
        "plan_observations": plan_observations(inspection),
        "context_checks": [c.model_dump() for c in context_checks],
        "verification_checks": [c.model_dump() for c in verification_checks],
        "unverified": unverified,
        "dependency_errors": list(errors),
        "change_reason": candidate.reason if candidate else None,
        "change_reason_source": "model_proposal" if candidate else None,
        "performance": verification.performance if verification else "not_run",
        "verification_level": level,
        "verification_scope": "current_dataset" if level == "result_compared" else None,
        "suggested_actions": actions,
    }
    result = RewriteResult(status=(candidate_status or "candidate_ready") if candidate else "report_only", reason_code=code,
                         client_ref=request.client_ref, target_id=current.target_id,
                         original_sql=current.sql, candidate=candidate, assessments=list(assessments),
                         candidates=list(candidates), verification=verification, verification_level=level, report=report)
    from rewrite.core.report_handoff import ReportContext
    result._report_context = ReportContext(inspection=inspection, schema=schema,
        context_checks=list(context_checks), verification_checks=list(verification_checks),
        case_matches=list(case_matches), errors=list(errors))
    return result
