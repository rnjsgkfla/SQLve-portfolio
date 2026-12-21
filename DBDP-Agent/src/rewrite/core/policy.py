"""Deterministic gates: retrieval similarity cannot compensate for a failed check."""
from datetime import datetime, timezone

from rewrite.core.models import CaseAssessment, Check
from rewrite.tools.sql import fingerprint, parameter_count, request_hash


def fresh(at, now, seconds):
    age = (now - at).total_seconds()
    return -5 <= age <= seconds


def check(name, passed, reason, evidence=()):
    return Check(name=name, status="unknown" if passed is None else "pass" if passed else "fail",
                 reason=reason, evidence=list(evidence))


def passed(checks):
    return all(c.status == "pass" for c in checks)


def no_failure(checks):
    return not any(c.status == "fail" for c in checks)


def case_eligible(checks):
    return no_failure(checks) and all(
        check.name != "schema_compatibility" or check.status == "pass" for check in checks)


def search_window(matches, limit):
    return sorted(matches, key=lambda m: (-m.score, m.case.case_id))[:limit]


def rank_cases(eligible, current):
    """Rank only eligible cases. Approval scope alone does not imply match quality."""
    sql = fingerprint(current.sql)

    def priority(pair):
        case, assessment = pair
        exact = current.parameters == case.original_parameters and sql == fingerprint(case.original_sql)
        return not exact, -assessment.retrieval_score, case.case_id

    # Within each evidence tier, try the best example of each strategy before repeats.
    confirmed, uncertain = [], []
    for pair in eligible:
        (confirmed if passed(pair[1].checks) else uncertain).append(pair)
    ranked = []
    for group in (confirmed, uncertain):
        seen = set()
        repeats = []
        for pair in sorted(group, key=priority):
            strategy = " ".join(pair[0].strategy.casefold().split())
            (repeats if strategy in seen else ranked).append(pair)
            seen.add(strategy)
        ranked.extend(repeats)
    return ranked


def same_type(observed, required):
    return " ".join(observed.lower().split()) == " ".join(required.lower().split())


def same_db(case, target_id, search=None):
    """True when the case was approved on the requesting target or another target of the same DB."""
    if case.target_id == target_id:
        return True
    return search is not None and (case.target_id in search.db_targets
                                   or (case.db_key is not None and case.db_key == search.db_key))


def portable(case):
    """True when the case declares column types for every relation it references."""
    typed = {r.relation.key() for r in case.requirements if r.kind == "column_type"}
    return all(relation.key() in typed for relation in case.relations)


def evidence_age(inspection, settings):
    return settings.max_evidence_age_seconds if inspection.origin == "live" else settings.max_handoff_age_seconds


def schema_is_fresh(schema, now, seconds):
    return schema.freshness != "stale" and fresh(schema.observed_at, now, seconds)


def context_checks(request, inspection, schema, settings, now=None):
    now = now or datetime.now(timezone.utc)
    report = request.reports[0]
    expected_hash = request_hash(report.target_id, report.sql, report.parameters)
    checks = [
        check("inspection_identity", inspection.target_id == report.target_id
              and inspection.request_hash == expected_hash, "도구 결과의 대상 DB·SQL·파라미터 일치", [inspection.snapshot_id]),
        check("fresh_inspection", fresh(inspection.observed_at, now, evidence_age(inspection, settings)),
              "현재 도구 관측의 유효 시간 확인" if inspection.origin == "live" else
              "인계 객체 생성 시각의 유효 범위 확인. 실행계획 실측 시각을 의미하지 않음", [inspection.snapshot_id]),
        check("object_binding", inspection.bindings_verified, "도구 서버의 실제 객체 바인딩 확인", [inspection.snapshot_id]),
        check("schema_identity", False if schema.target_id != report.target_id else
              None if schema.schema_revision is None or inspection.schema_revision is None
              else schema.schema_revision == inspection.schema_revision,
              "스키마 저장소와 현재 DB 스키마 리비전 일치"),
        check("fresh_schema", schema_is_fresh(schema, now, settings.max_evidence_age_seconds
              if schema.origin == "live" else settings.max_handoff_age_seconds),
              "스키마 수집 실패로 이전 수집본을 반환함" if schema.freshness == "stale"
              else "스키마 메타데이터 유효 시간 확인"),
        check("schema_coverage", {r.key() for r in inspection.relations} == {t.key() for t in schema.tables}
              and len(schema.tables) == len({t.key() for t in schema.tables}),
              "현재 SQL의 모든 실제 참조 객체에 대한 스키마 확인"),
        check("query_bottleneck", inspection.primary_wait == "query",
              "락·외부 원인이 아닌 SQL 처리 병목으로 관측됨", [inspection.snapshot_id]),
    ]
    if inspection.origin == "live":
        checks.append(check("blocking_observed", None if inspection.blocking_pids is None else not inspection.blocking_pids,
                            "대상 쿼리의 차단 세션 관측 결과 확인", [inspection.snapshot_id]))
    else:
        checks.append(check("upstream_diagnosis", True,
            "병목 분류는 선행 에이전트 판단을 사용함. 현재 락 상태를 새로 관측했다는 뜻은 아님"))
    return checks


def assess(match, request, inspection, schema, now=None, *, search=None):
    now = now or datetime.now(timezone.utc)
    case, current = match.case, request.reports[0]
    # PostgreSQL may append distribution/build information after its version token.
    observed_version = (inspection.db_version or "").split(maxsplit=1)
    approved_version = case.db_version.split(maxsplit=1)
    checks = [check("approval", case.approval_status == "approved" and bool(case.approved_by)
                    and case.approved_at is not None and case.approved_at <= now
                    and (case.valid_until is None or now <= case.valid_until),
                    "유효한 DBA 승인과 만료 여부 확인", [case.case_id]),
              check("target", same_db(case, current.target_id, search), "같은 DB(DB 식별자)에서 승인된 사례"),
              # A revision number only identifies a schema within its own target. Cases approved on another
              # target of the same DB fail here and can still pass through their declared structure (see portable()).
              check("schema_revision", False if case.target_id != current.target_id
                    else None if inspection.schema_revision is None
                    else case.schema_revision == inspection.schema_revision,
                    "같은 대상 DB에서 승인됐고 사례와 현재 스키마 리비전이 일치"),
              check("db_version", observed_version[0] == approved_version[0] if observed_version and approved_version else None,
                    "검증 당시 DB 버전 일치"),
              check("relations", {r.key() for r in case.relations} == {r.key() for r in inspection.relations},
                    "동일한 실제 참조 테이블 집합"),
              check("bottleneck", bool(set(case.bottlenecks) & set(inspection.bottlenecks)),
                    "사례가 해결한 병목이 현재에도 관측됨", [inspection.snapshot_id])]
    try:
        relaxed_match = False
        if case.scope == "exact_sql":
            matches = (fingerprint(current.sql) == fingerprint(case.original_sql)
                       and current.parameters == case.original_parameters)
        else:
            matches = fingerprint(current.sql, template=True) == fingerprint(case.original_sql, template=True)
            if not matches and inspection.origin == "handoff" and parameter_count(current.sql):
                matches = fingerprint(current.sql, template=True, preserve_repeats=False) == fingerprint(
                    case.original_sql, template=True, preserve_repeats=False)
                relaxed_match = matches
        checks.append(check("approved_scope", matches, "DBA가 승인한 SQL 또는 템플릿 범위 확인"))
        if relaxed_match:
            checks.append(check("template_repetition", None,
                "Monitoring 정규화 SQL을 값의 위치로 매칭함. 상수/파라미터의 반복 관계는 별도 확인 필요",
                [case.case_id, inspection.snapshot_id]))
    except ValueError:
        checks.append(check("approved_scope", False, "사례 SQL을 파싱할 수 없음"))
    tables = {t.key(): t for t in schema.tables}
    for index, requirement in enumerate(case.requirements):
        table = tables.get(requirement.relation.key())
        satisfied = None
        if table:
            if requirement.kind == "column_type":
                column = {c.name: c for c in table.columns}.get(requirement.columns[0])
                satisfied = column is not None and same_type(column.data_type, requirement.data_type)
            elif requirement.kind == "not_null":
                columns = {c.name: c for c in table.columns}
                if any(c not in columns or columns[c].nullable is None for c in requirement.columns):
                    satisfied = None
                else:
                    satisfied = all(not columns[c].nullable for c in requirement.columns)
            elif requirement.kind == "unique_key":
                satisfied = None if table.unique_keys is None else any(
                    set(key) == set(requirement.columns) for key in table.unique_keys)
            else:
                satisfied = requirement.index_definition in table.indexes
        checks.append(check(f"schema_requirement_{index}", satisfied,
                            requirement.model_dump_json(), [case.case_id]))
    for metric in case.metric_ranges:
        value = inspection.metrics.get(metric.metric)
        checks.append(check("metric:" + metric.metric,
                            None if value is None else metric.minimum <= value <= metric.maximum,
                            f"{metric.metric}: 현재={value}, 승인 범위=[{metric.minimum}, {metric.maximum}]",
                            [inspection.snapshot_id, case.case_id]))
    return CaseAssessment(case_id=case.case_id, retrieval_score=match.score, checks=checks)


def verification_checks(result, request, candidate, inspection, settings, now=None):
    now = now or datetime.now(timezone.utc)
    current = request.reports[0]
    return [
        check("verification_identity", result.target_id == current.target_id
              and result.request_hash == request_hash(current.target_id, current.sql, current.parameters)
              and result.candidate_hash == request_hash(current.target_id, candidate.sql, current.parameters)
              and result.snapshot_id == inspection.snapshot_id,
              "검증 결과가 현재 원본·후보·파라미터·스냅샷에 귀속됨", [result.evidence_id]),
        check("verification_freshness", fresh(result.observed_at, now, settings.max_evidence_age_seconds)
              and (inspection.origin != "live" or fresh(inspection.observed_at, now, settings.max_evidence_age_seconds)),
              "새 검증 응답과 실시간 관측의 최신성 확인. 인계 생성 시각은 생성 후 재검사하지 않음", [result.evidence_id]),
        check("semantic_equivalence", None if result.semantics == "unknown" else result.semantics == "passed"
              and result.method in {"rule_proof", "formal_proof", "result_comparison"},
              "규칙·형식 증명 또는 해당 데이터 범위의 결과 비교 통과", [result.evidence_id]),
    ]
