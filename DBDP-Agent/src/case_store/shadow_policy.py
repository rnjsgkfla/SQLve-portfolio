"""Scope assessment for BGE review-only candidates."""
from datetime import datetime, timezone
from rewrite.core import reuse
from rewrite.core.models import CaseAssessment
from rewrite.core.policy import check, passed, context_checks
from rewrite.tools.sql import fingerprint, parameter_count

def assess(match, request, inspection, schema, now=None, *, reuse_level=3):
    now = now or datetime.now(timezone.utc)
    case, current = match.case, request.reports[0]
    # PostgreSQL may append distribution/build information after its version token.
    observed_version = (inspection.db_version or "").split(maxsplit=1)
    approved_version = case.db_version.split(maxsplit=1)
    pattern = case.scope == "rewrite_pattern"
    overlap = set(case.bottlenecks) & set(inspection.bottlenecks)
    if reuse_level:
        overlap -= reuse.GENERIC
    checks = [check("approval", case.approval_status == "approved" and bool((case.approved_by or "").strip())
                    and case.approved_at is not None and case.approved_at <= now
                    and (case.valid_until is None or now <= case.valid_until),
                    "유효한 DBA 승인과 만료 여부 확인", [case.case_id]),
              check("target", case.target_id == current.target_id, "동일 대상 DB에 승인된 사례"),
              check("schema_revision", None if inspection.schema_revision is None else case.schema_revision == inspection.schema_revision,
                    "사례와 현재 스키마 리비전 일치"),
              check("db_version", observed_version[0] == approved_version[0] if observed_version and approved_version else None,
                    "검증 당시 DB 버전 일치"),
              check("relations", reuse.pattern_relations(case.pattern, inspection.relations) if pattern
                    else {r.key() for r in case.relations} == {r.key() for r in inspection.relations},
                    "승인 범위의 실제 참조 테이블 확인"),
              check("bottleneck", bool(overlap),
                    "사례가 해결한 병목이 현재에도 관측됨", [inspection.snapshot_id])]
    try:
        relaxed_match = False
        if pattern:
            matches = reuse_level == 3 and bool(reuse.approved_transform(case, current, inspection, schema))
        elif case.scope == "exact_sql":
            matches = (fingerprint(current.sql) == fingerprint(case.original_sql)
                       and reuse.typed(current.parameters) == reuse.typed(case.original_parameters))
        else:
            matches = fingerprint(current.sql, template=True) == fingerprint(case.original_sql, template=True)
            if not matches and inspection.origin == "handoff" and parameter_count(current.sql):
                matches = fingerprint(current.sql, template=True, preserve_repeats=False) == fingerprint(
                    case.original_sql, template=True, preserve_repeats=False)
                relaxed_match = matches
            if matches and reuse_level and not relaxed_match:
                matches = reuse_level >= 2 and reuse.template_allowed(case, current)
        checks.append(check("approved_scope", matches, "DBA가 승인한 SQL·템플릿·변환 규칙 범위 확인"))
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
                column = next((c for c in table.columns if c.name == requirement.columns[0]), None)
                satisfied = (column is not None and " ".join(column.data_type.lower().split())
                             == " ".join(requirement.data_type.lower().split()))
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
