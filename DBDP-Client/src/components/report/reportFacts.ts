import type { BuilderReport, ReportDetail, SectionStatus } from '@/api/report'

import {
  DASH,
  formatDateTime,
  formatMs,
  shownReason,
  missingLabel,
  NEXT_ROUTE_LABELS,
  reasonCodeLabel,
  signalLabel,
  type Tone,
} from './reportFormat'

/**
 * 보고서 본문의 사실 목록. 화면(`reportSections`)과 PDF(`reportPrint`)가 같은 값을 쓰도록 여기서 한 번만
 * 만든다. 값은 Report Builder JSON에서 읽고, 비어 있는 영역은 "미수집"으로 남긴다.
 */
export interface Fact {
  key?: string
  label: string
  value: string
  verdict?: { text: string; tone: Tone }
  /** 이름을 강조할 색 (미확인) */
  labelTone?: Tone
  /** 값이 없어 `-`로 적은 줄 */
  missing?: boolean
  mono?: boolean
  /** 0처럼 볼 것이 없는 값. 흐리게 적어 의미 있는 값이 먼저 보이게 한다 */
  quiet?: boolean
  /** 이 줄이 기대는 근거 번호 (`e1`, `e2`). 근거 구역의 번호와 같다 */
  refs?: string[]
}

interface SectionLike {
  status: SectionStatus
  reason: string | null
}

/** 비어 있는 영역의 한 줄: 값은 `-`, 판정 자리에 왜 비었는지(미수집·수집 실패·해당 없음). 값이 있으면 null */
function missingFact(label: string, section: SectionLike): Fact | null {
  const text = missingLabel(section.status)
  if (!text) return null
  return { label, value: DASH, missing: true, verdict: { text, tone: 'muted' } }
}

/** 비어 있는 칸에 그 까닭을 적는다 (`-` 대신). 화면에 적을 수 없는 까닭이면 그대로 둔다 */
function withReason(fact: Fact | null, reason: string | null) {
  const shown = shownReason(reason)
  return fact && shown ? { ...fact, value: shown, missing: false } : fact
}

/** 값이 없는 한 줄 */
function emptyFact(label: string): Fact {
  return { label, value: DASH, missing: true }
}

/** 근거 번호의 짧은 이름: `qc:qc_demo:e2` → `e2` */
export function shortRef(id: string) {
  return id.slice(id.lastIndexOf(':') + 1)
}

function refsOf(ids: string[] | undefined) {
  return ids && ids.length > 0 ? ids.map(shortRef) : undefined
}

/** 실행시간 막대 두 줄과 그 설명. 잴 수 없으면 `bars`가 비어 있다 */
export interface TimeComparison {
  note: string
  bars: {
    label: string
    ms: number
    kind: 'before' | 'after' | 'target'
    /** 값 옆 판정. 후보는 줄어든 비율과 목표 대비 두 개가 붙을 수 있다 */
    tags?: { text: string; tone: Tone }[]
  }[]
  /** 막대를 그릴 수 없는 이유 */
  missing: string | null
  /** 막대 아래 덧붙일 말 (목표 시간의 출처, 경계선, 시간 초과) */
  remarks: string[]
}

function environmentLabel(detail: ReportDetail) {
  return detail.meta.target.environment === 'STAGING' ? '스테이징' : '운영'
}

/** 목표 시간과 그 출처 (`query_cost.basis`). Query Check가 판단 축을 주지 않았으면 null */
function latencyTarget({ report }: ReportDetail) {
  const basis = report.conclusion.axes?.query_cost?.basis
  const ms = basis?.latency_target_ms ?? null
  if (ms === null) return null
  return {
    ms,
    remark: basis?.target_source
      ? basis.target_source === 'request'
        ? '목표는 요청에 적은 값'
        : '목표는 기본값'
      : null,
  }
}

function monitoringHandoff(report: BuilderReport) {
  const queries = report.subject.queries
  if (report.entry.type !== 'incident' || queries.length !== 1 || !queries[0].queryid) return
  return report.evidence?.find(
    (item) =>
      item.kind === 'upstream_report' &&
      item.source_ref?.startsWith('monitoring:') &&
      item.data?.query?.queryid === queries[0].queryid,
  )?.data
}

/** Monitoring stores cumulative statement statistics as SQL evidence in older reports.
 * Bind claims to the same single-row tool result and original query before using them.
 */
function originalStatementStats(report: BuilderReport) {
  const queries = report.subject.queries
  const queryid = queries.length === 1 ? queries[0].queryid : null
  if (report.entry.type !== 'incident' || !queryid) return null
  const stats = monitoringHandoff(report)?.runtime_stats
  if (
    stats &&
    Number.isSafeInteger(stats.calls) &&
    stats.calls > 0 &&
    Number.isFinite(stats.mean_ms) &&
    stats.mean_ms >= 0
  ) {
    return {
      calls: stats.calls,
      ms: stats.mean_ms,
      written:
        Number.isSafeInteger(stats.temp_blks_written) && stats.temp_blks_written >= 0
          ? stats.temp_blks_written
          : null,
    }
  }
  const evidence = report.evidence ?? []
  for (const tool of evidence) {
    if (
      tool.kind !== 'tool_result' ||
      !tool.source_ref ||
      tool.data?.tool !== 'execute_sql' ||
      tool.data.status !== 'success' ||
      tool.data.rows !== 1
    )
      continue
    const claims = evidence.flatMap((item) => {
      const claim = item.data?.claim
      return item.kind === 'diagnosis_claim' &&
        item.source_ref === tool.source_ref &&
        typeof claim === 'object' &&
        claim?.source === 'sql' &&
        typeof claim.claim === 'string'
        ? [claim.claim]
        : []
    })
    if (!claims.some((claim) => /\bqueryid\s+(-?\d+)\b/i.exec(claim)?.[1] === queryid)) continue
    for (const claim of claims) {
      const match = /\bcalls\s+(\d+),\s*mean_exec_time\s+(\d+(?:\.\d+)?)(?=,|\s|$)/i.exec(claim)
      if (
        match &&
        Number.isSafeInteger(Number(match[1])) &&
        Number(match[1]) > 0 &&
        Number.isFinite(Number(match[2]))
      ) {
        const temp = /\btemp_blks_written\s+(\d+)(?![\d.])/i.exec(claim)
        return {
          calls: Number(match[1]),
          ms: Number(match[2]),
          written: temp ? Number(temp[1]) : null,
        }
      }
    }
  }
  return null
}

function originalPlan(report: BuilderReport) {
  const plan = monitoringHandoff(report)?.plan
  if (plan?.mode !== 'estimated' || !Array.isArray(plan.nodes)) return []
  return plan.nodes.flatMap((n) => (typeof n?.node === 'string' ? [n.node] : []))
}

/**
 * 후보가 있으면 현재 → 후보 → 목표, 없으면 현재 → 목표.
 * 후보가 많이 줄였어도 목표를 넘으면 그 사실을 같이 적는다 (줄어든 비율만 보고 승인하지 않게).
 */
export function timeComparison(
  detail: ReportDetail,
  percent: (before: number, after: number) => string,
): TimeComparison {
  const { report } = detail
  const { performance } = report
  if (
    report.entry.type === 'incident' &&
    report.entry.environment === 'production' &&
    performance.measurement === 'not_run' &&
    performance.candidate_ms == null &&
    report.rewrite.candidate
  ) {
    const stats = originalStatementStats(report)
    return {
      note: stats ? `운영 관측 · 호출 ${stats.calls.toLocaleString('ko-KR')}회` : '',
      bars: stats ? [{ label: '원본 평균', ms: stats.ms, kind: 'before' }] : [],
      missing: stats ? null : '원본 평균 미수집',
      remarks: ['후보 실행시간 · 운영 미측정'],
    }
  }
  if (report.rewrite.candidate) {
    // 원본만 재고 후보는 재지 않은 보고서는 원본 시간이 판단 축이나 관측값에만 들어 있다
    const before =
      performance.original_ms ??
      report.conclusion.axes?.query_cost?.basis?.measured_ms ??
      performance.original_observation?.execution_ms ??
      null
    const after = performance.candidate_ms
    const note = `${environmentLabel(detail)} ${performance.measurement === 'estimated_only' ? '추정' : '실측'}`
    const missing = missingLabel(performance.status)
    if (missing || before === null) {
      const reason = shownReason(performance.reason)
      return {
        note: '',
        bars: [],
        missing: `${missing ?? '미수집'}${reason ? `. ${reason}` : ''}`,
        remarks: [],
      }
    }
    const target = latencyTarget(detail)
    if (after === null) {
      // 후보를 재지 않았어도 원본과 목표는 보여 준다. 후보는 재지 않았다는 사실만 적는다
      const bars: TimeComparison['bars'] = [
        {
          label: '현재',
          ms: before,
          kind: 'before',
          tags: target
            ? [before > target.ms ? { text: '초과', tone: 'bad' } : { text: '이내', tone: 'good' }]
            : undefined,
        },
      ]
      if (target) bars.push({ label: '목표', ms: target.ms, kind: 'target' })
      return {
        note,
        missing: null,
        bars,
        remarks: [
          `후보 실행시간 · ${environmentLabel(detail)} 미측정`,
          ...(target?.remark ? [target.remark] : []),
        ],
      }
    }
    const bars: TimeComparison['bars'] = [
      { label: '현재', ms: before, kind: 'before' },
      {
        label: detail.viewing?.label ?? '후보 A',
        ms: after,
        kind: 'after',
        tags: [
          { text: percent(before, after), tone: after < before ? 'good' : 'bad' },
          ...(target
            ? [
                after > target.ms
                  ? { text: '목표 초과', tone: 'bad' as const }
                  : { text: '목표 이내', tone: 'good' as const },
              ]
            : []),
        ],
      },
    ]
    if (target) bars.push({ label: '목표', ms: target.ms, kind: 'target' })
    return { note, missing: null, remarks: target?.remark ? [target.remark] : [], bars }
  }

  const basis = report.conclusion.axes?.query_cost?.basis
  const observation = performance.original_observation
  const measured = basis?.measured_ms ?? observation?.execution_ms ?? null
  const target = basis?.latency_target_ms ?? null
  const calls = observation?.same_statement_calls ?? null
  const note = [
    `${environmentLabel(detail)} 실측`,
    calls !== null ? `호출 ${calls.toLocaleString('ko-KR')}회` : null,
  ]
    .filter(Boolean)
    .join(', ')
  // 잰 값이 없으면 "실측"이라고 적지 않는다
  if (measured === null) return { note: '', bars: [], missing: '미수집', remarks: [] }
  const bars: TimeComparison['bars'] = [
    {
      label: '현재',
      ms: measured,
      kind: 'before',
      tags:
        target === null
          ? undefined
          : [measured > target ? { text: '초과', tone: 'bad' } : { text: '이내', tone: 'good' }],
    },
  ]
  if (target !== null) bars.push({ label: '목표', ms: target, kind: 'target' })
  const remarks: string[] = []
  if (target !== null && basis?.target_source) {
    remarks.push(basis.target_source === 'request' ? '목표는 요청에 적은 값' : '목표는 기본값')
  }
  if (basis?.borderline) remarks.push('목표의 ±20% 안, 다시 재야 판단 가능')
  if (basis?.timed_out || observation?.measurement_timed_out) {
    remarks.push('제한 시간 초과로 끝까지 재지 못함')
  }
  return { note, missing: null, bars, remarks }
}

/**
 * SQL 말고 DB에 바꾸는 것이 있는지 (`approval_target.kind`).
 * "없음. SQL만 변경"은 백엔드가 `rewrite_sql`이라고 했을 때만 적는다. 값이 안 왔으면 `-`(미수집),
 * 모르는 값이면 그 값을 그대로 적고 확인하게 한다. DDL이 있는데 "없음"으로 보이면 안 되는 칸이다.
 */
function changeFact(kind: string | undefined): Fact {
  const need = { text: '확인 필요', tone: 'warn' as const }
  if (kind === 'rewrite_sql') {
    return {
      label: 'DDL',
      value: '없음. SQL만 변경',
      verdict: { text: '해당 없음', tone: 'muted' },
    }
  }
  if (kind === 'index_ddl') return { label: 'DDL', value: '있음. 인덱스를 만듦', verdict: need }
  if (kind === 'statistics') return { label: 'DDL', value: '없음. 통계를 바꿈', verdict: need }
  if (kind === 'config') return { label: 'DDL', value: '없음. DB 설정을 바꿈', verdict: need }
  if (!kind) {
    return { label: 'DDL', value: DASH, missing: true, verdict: { text: '미수집', tone: 'muted' } }
  }
  return { label: 'DDL', value: kind, verdict: need }
}

const VERIFY_METHOD: Record<string, string> = {
  result_comparison: '두 SQL의 결과를 비교함',
  rule_proof: '규칙으로 같음을 증명함',
  formal_proof: '형식 증명으로 확인함',
}

const VERIFY_SCOPE: Record<string, string> = {
  current_dataset: '현재 데이터 범위',
  external_proof: '데이터와 무관',
}

/** 검증 (후보 있음): 결과 동일, 운영 실행계획, DDL, 측정 조건 */
export function verificationFacts(detail: ReportDetail): Fact[] {
  const { report } = detail
  const { verification, prod_plan_check: plan, environment_comparison: env } = report
  const planText = {
    match: { value: '스테이징과 같음', verdict: { text: '통과', tone: 'good' as const } },
    differs: { value: '스테이징과 다름', verdict: { text: '확인 필요', tone: 'bad' as const } },
    unavailable: { value: '비교할 수 없음', verdict: { text: '미확인', tone: 'warn' as const } },
  }
  const how = [
    verification.method ? VERIFY_METHOD[verification.method] : null,
    verification.scope ? VERIFY_SCOPE[verification.scope] : null,
  ].filter(Boolean)
  const outcomeReasons: Partial<Record<NonNullable<typeof verification.outcome>, string>> = {
    not_run: '원본과 후보 SQL의 결과를 비교하지 않았습니다.',
    unavailable: '검증 서비스에서 결과를 받지 못했습니다.',
    rejected_response: '현재 후보의 검증 근거로 사용할 수 없는 응답입니다.',
    unknown: '원본과 후보 SQL의 결과가 같은지 확인하지 못했습니다.',
  }
  const evidenceReason = report.evidence?.find(
    (item) => item.id === verification.evidence_ref && item.kind === 'verification',
  )?.data?.reason
  const verifierReasons: Record<string, string> = {
    'row selection with LIMIT or OFFSET is outside this comparison':
      '검증 당시 이 SQL의 LIMIT 또는 OFFSET 조건은 비교 지원 범위 밖이었습니다.',
    'ordered LIMIT reached; boundary ties were not verified':
      '결과 행 수가 LIMIT에 도달해 경계에 있는 동순위 행을 확인할 수 없습니다.',
    'candidate order is unspecified': '후보 SQL에서 결과 순서를 지정하지 않았습니다.',
    'result exceeds row comparison limit': '결과 행 수가 검증기의 비교 한도를 초과했습니다.',
    'concrete parameters required': '비교에 필요한 파라미터 값이 없습니다.',
    'comparison timed out': '비교 제한 시간을 초과해 결과 동일성을 확인하지 못했습니다.',
  }
  const reason =
    verification.reason ??
    (verification.outcome !== 'passed' && evidenceReason
      ? verifierReasons[evidenceReason]
      : null) ??
    (verification.outcome && outcomeReasons[verification.outcome]) ??
    null
  const missing = missingFact('결과 동일', verification)
  const checks = report.rewrite.checks ?? []
  const unresolved = checks.filter(
    ({ scope, case_id, check }) =>
      (scope === 'verification' ||
        (scope === 'case' && case_id === report.rewrite.candidate?.case_id)) &&
      (check.status === 'fail' || check.status === 'unknown') &&
      check.reason,
  )
  return [
    (missing && reason ? { ...missing, value: reason, missing: false } : missing) ?? {
      label: '결과 동일',
      value: reason ?? (how.length > 0 ? how.join(', ') : DASH),
      verdict:
        verification.outcome === 'passed'
          ? { text: '통과', tone: 'good' }
          : verification.outcome === 'failed'
            ? { text: '실패', tone: 'bad' }
            : { text: '판단 불가', tone: 'warn' },
    },
    ...Array.from(
      new Set(
        unresolved.map(
          ({ check }) => `${check.status === 'fail' ? '실패' : '미확인'} · ${check.reason}`,
        ),
      ),
      (value) => ({
        label: '검증 시 확인할 사항',
        key: value,
        value,
      }),
    ),
    ...report.dependency_errors
      .filter((error) => error.dependency === 'verifier')
      .map((error, index) => ({
        label: '검증 서비스',
        key: `verifier-${index}`,
        value: error.message,
      })),
    withReason(missingFact('운영 실행계획', plan), plan.reason) ?? {
      label: '운영 실행계획',
      ...planText[plan.result ?? 'unavailable'],
    },
    changeFact(report.approval_target?.kind),
    // 스테이징과 운영의 차이가 실제로 있을 때만 `warn`으로 둔다. 차이가 없는데도 `warn`이면
    // 후보 보고서마다 "승인 전 확인"에 올라가 정말 봐야 할 항목이 묻힌다(#205 리뷰)
    missingFact('측정 조건', env) ?? {
      label: '측정 조건',
      value: env.rows.map((row) => row.claim ?? row.label).join(', ') || '차이 없음',
      verdict: { text: '참고', tone: env.rows.length > 0 ? 'warn' : 'plain' },
    },
  ]
}

/** 진단 요약: 병목 한 문장과, 다음 경로를 그렇게 정한 이유 */
export interface DiagnosisLead {
  /** 병목 한 문장. 진단이 비어 있으면 null */
  headline: string | null
  /** 진단이 비어 있는 까닭 (미수집·수집 실패·해당 없음) */
  missing: string | null
  /** 다음 경로 (SQL 재작성 대상 …)와 문제 분류. 둘 다 모르면 null */
  route: string | null
  /** 그렇게 정한 이유. 병목 문장과 같은 말은 뺀다 */
  reasons: string[]
}

export function diagnosisLead({ report }: ReportDetail): DiagnosisLead {
  const { conclusion } = report
  const missing = missingLabel(conclusion.status)
  const headline = missing ? null : conclusion.headline
  return {
    headline,
    missing,
    route:
      [report.next_route ? NEXT_ROUTE_LABELS[report.next_route] : null, conclusion.problem_class]
        .filter(Boolean)
        .join(', ') || null,
    reasons: (report.route_source?.reasons ?? []).filter((text) => text && text !== headline),
  }
}

/** 축 상태 → 화면 문구와 색. 모르는 값은 그대로 적는다 */
const AXIS_STATUS: Record<string, { text: string; tone: Tone }> = {
  measured_high: { text: '목표 초과', tone: 'bad' },
  potentially_high: { text: '높을 수 있음', tone: 'warn' },
  no_high_cost_observed: { text: '목표 이내', tone: 'good' },
  review_needed: { text: 'SQL 변경 검토 필요', tone: 'warn' },
  not_established: { text: '필요성 확인 안 됨', tone: 'plain' },
  deferred: { text: '판단 미룸', tone: 'plain' },
  conflict_observed: { text: '잠금 충돌 관측', tone: 'bad' },
  contention_candidate: { text: '경합 가능', tone: 'warn' },
  no_risk_observed: { text: '관측된 위험 없음', tone: 'good' },
  unknown: { text: '알 수 없음', tone: 'muted' },
}

type AxisLike = { status: string; reason: string | null; evidence_refs?: string[] } | undefined

function axisFact(label: string, axis: AxisLike): Fact {
  if (!axis) return emptyFact(label)
  return {
    label,
    value: axis.reason ?? DASH,
    verdict: AXIS_STATUS[axis.status] ?? { text: axis.status, tone: 'plain' },
    refs: refsOf(axis.evidence_refs),
  }
}

/**
 * 쿼리 비용 칸. 잰 값과 목표가 숫자로 오면 요약의 실행시간 막대와 같은 단위(`54.2 s`)로 적는다.
 * 사유 문장은 ms로 적혀 와서(`실측 54,200ms`), 그대로 두면 위의 `54.2 s`와 다른 값처럼 읽힌다.
 */
function costFact(axis: NonNullable<BuilderReport['conclusion']['axes']>['query_cost']): Fact {
  const fact = axisFact('쿼리 비용', axis)
  const basis = axis?.basis
  if (basis?.measured_ms == null) return fact
  const parts = [`실측 ${formatMs(basis.measured_ms)}`]
  if (basis.latency_target_ms != null) parts.push(`목표 ${formatMs(basis.latency_target_ms)}`)
  return { ...fact, value: parts.join(', ') }
}

/** 재작성 후보가 있는지, 없으면 왜 없는지 */
function candidateFact(report: BuilderReport): Fact {
  const { rewrite } = report
  if (rewrite.candidate) {
    return {
      label: '재작성 후보',
      value: `승인 사례 ${rewrite.candidate.case_id} 참고`,
      verdict: { text: '있음', tone: 'plain' },
    }
  }
  return (
    missingFact('재작성 후보', rewrite) ?? {
      label: '재작성 후보',
      value: rewrite.decision ? reasonCodeLabel(rewrite.decision.reason_code) : DASH,
      verdict: { text: '없음', tone: 'plain' },
    }
  )
}

/**
 * 진단의 판단 축 네 칸: 쿼리 비용, 튜닝 필요성, 운영 위험, 재작성 후보.
 * 칸마다 상태와 그렇게 본 이유를 함께 적는다. 값이 없는 칸은 `-`다.
 */
export function axisFacts({ report }: ReportDetail): Fact[] {
  const axes = report.conclusion.axes
  if (!axes && report.conclusion.headline && monitoringHandoff(report)) {
    return [{ label: '모니터링 진단', value: report.conclusion.headline }, candidateFact(report)]
  }
  return [
    costFact(axes?.query_cost),
    axisFact('튜닝 필요성', axes?.tuning_need),
    axisFact('운영 위험', axes?.operational_risk),
    candidateFact(report),
  ]
}

const PLAN_BASIS: Record<string, string> = { measured: '실측', estimated: '예상' }

function countText(value: number | null | undefined, unit: string) {
  return value == null ? DASH : `${value.toLocaleString('ko-KR')}${unit}`
}

/**
 * 원본 쿼리를 보며 모은 관측값. 운영 위험 판단의 재료다.
 * 모으지 못한 값은 0이 아니라 `-`로 적는다.
 */
export function observationFacts({ report }: ReportDetail): Fact[] {
  const seen = report.performance.original_observation
  const plan = originalPlan(report)
  const stats = originalStatementStats(report)
  if (!seen && (plan.length || stats)) {
    const facts: Fact[] = []
    if (plan.length)
      facts.push({ label: '원본 예상 실행계획 (노드 순서)', value: plan.join(' · ') })
    if (stats) facts.push({ label: '같은 문장 호출', value: countText(stats.calls, '회') })
    if (stats?.written != null)
      facts.push({ label: '누적 임시 블록 쓰기', value: countText(stats.written, '블록') })
    return facts
  }
  const basis = seen?.plan_basis
  return [
    { label: '실행계획', value: basis ? (PLAN_BASIS[basis] ?? basis) : DASH },
    { label: '같은 문장 호출', value: countText(seen?.same_statement_calls, '회') },
    { label: '같은 테이블을 쓰는 문장', value: countText(seen?.related_statements, '개') },
    { label: '그중 쓰기 문장', value: countText(seen?.related_writing_statements, '개') },
    { label: 'SELECT 잠금 충돌', value: countText(seen?.select_lock_conflicts, '건') },
    { label: '다른 잠금 대기', value: countText(seen?.other_lock_waits, '건') },
  ].map((fact) => ({ ...fact, missing: fact.value === DASH, quiet: /^0\D/.test(fact.value) }))
}

/** 병목 한 건 (실행계획 노드 하나) */
export interface BottleneckRow {
  node: string
  location: string
  signal: string
  basis: string
  claim: string
  refs: string
}

export function bottleneckRows(report: BuilderReport): BottleneckRow[] {
  const { conclusion } = report
  if (
    !conclusion.bottlenecks.length &&
    conclusion.primary_cause?.statement &&
    monitoringHandoff(report)
  ) {
    return [
      {
        node: DASH,
        location: DASH,
        signal: '모니터링 진단',
        basis: '진단 근거',
        claim: [conclusion.primary_cause.statement, conclusion.primary_cause.confidence_basis]
          .filter(Boolean)
          .join(' '),
        refs: DASH,
      },
    ]
  }
  return conclusion.bottlenecks.map((item) => ({
    node: item.node_id == null ? DASH : `#${item.node_id}`,
    location: item.location ?? DASH,
    signal: signalLabel(item.signal) ?? DASH,
    basis: item.basis ? (PLAN_BASIS[item.basis] ?? item.basis) : DASH,
    claim: item.claim || DASH,
    refs: refsOf(item.evidence_refs)?.join(', ') ?? DASH,
  }))
}

/**
 * 병목 노드가 읽는 테이블 이름. SQL에서 그 이름을 칠하는 데 쓴다.
 *
 * 백엔드의 병목은 실행계획 노드 기준이라 SQL 줄 번호가 없다. 대신 노드 위치(`Seq Scan on web_sales`)와
 * 규칙 신호의 `relation`에 테이블 이름이 있어, 그 이름이 SQL에 나오는 자리를 가리킬 수 있다.
 * 조인 노드(`Hash Join`)처럼 테이블 하나를 가리키지 않는 병목은 칠할 곳이 없다.
 * 스키마가 붙어 오면(`public.orders`) 이름만 남긴다.
 */
export function bottleneckRelations({ conclusion, rule_advisories }: BuilderReport): string[] {
  const names = [
    ...conclusion.bottlenecks.map((item) => / on ([\w.]+)/.exec(item.location ?? '')?.[1]),
    ...rule_advisories.map((item) => item.signal.relation),
  ]
  const bare = names.flatMap((name) => (name ? [name.slice(name.lastIndexOf('.') + 1)] : []))
  return [...new Set(bare)]
}

const CONFIDENCE: Record<string, string> = { high: '높음', medium: '중간', low: '낮음' }

/**
 * 주원인과 원인 사슬 (모니터링 진단). 확신도는 그렇게 본 근거와 함께 적는다.
 * Query Check 보고서에는 이 값이 없어 null이다.
 */
export function causeFacts({ conclusion }: BuilderReport): Fact[] | null {
  const cause = conclusion.primary_cause
  if (!cause) return null
  const level = cause.confidence ? (CONFIDENCE[cause.confidence] ?? cause.confidence) : null
  // 확신도는 등급만 적으면 무엇을 보고 그렇게 판단했는지 알 수 없어, 근거를 같은 줄에 잇는다
  const confidence = [level, cause.confidence_basis].filter(Boolean).join('. ')
  return [
    { label: '주원인', value: cause.statement ?? DASH, missing: !cause.statement },
    {
      label: '대상',
      value: cause.entity ?? DASH,
      mono: Boolean(cause.entity),
      missing: !cause.entity,
    },
    { label: '확신도', value: confidence || DASH, missing: !confidence },
    ...(conclusion.causal_chain ?? []).map((item, index): Fact => ({
      key: `chain-${index}`,
      label: `${item.order ?? index + 1}단계`,
      value: item.entity ? `${item.step} (${item.entity})` : item.step,
    })),
  ]
}

/** 대상 테이블 한 줄 */
export interface TableRow {
  name: string
  rows: string
  size: string
}

function sizeText(bytes: number | null | undefined) {
  if (bytes == null) return DASH
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

export function tableRows({ subject }: BuilderReport): TableRow[] {
  return (subject.tables ?? []).map((table) => ({
    name: table.name,
    rows: countText(table.rows, '행'),
    size: sizeText(table.size_bytes),
  }))
}

const PARAMETER_STATE: Record<string, string> = {
  provided: '값을 넣어 측정',
  not_required: '해당 없음 ($n 미사용)',
  missing: '값 없음, 실측 불가',
}

/** 측정에 쓴 `$n` 값: `$1 = 42, $2 = 'Y'` */
export function parameterFact({ subject }: BuilderReport): Fact {
  const query = subject.queries[0]
  const entries = Object.entries(query?.parameters ?? {})
  const state = query?.parameter_state ? PARAMETER_STATE[query.parameter_state] : undefined
  if (entries.length === 0) {
    return { label: '파라미터', value: state ?? DASH, missing: !state }
  }
  return {
    label: '파라미터',
    value: entries.map(([name, value]) => `$${name} = ${JSON.stringify(value)}`).join(', '),
    mono: true,
  }
}

const EVIDENCE_SOURCE: Record<string, string> = {
  schema: '스키마',
  plan: '실행계획',
  sql: 'SQL',
  queries: '쿼리 통계',
  logs: '로그',
  locks: '잠금',
  stats: '통계',
  settings: '설정',
}

/** 근거 한 줄. 번호는 축과 병목에 적힌 근거 번호와 같다 */
export interface EvidenceRow {
  ref: string
  source: string
  claim: string
  observedAt: string
}

/**
 * 진단 주장에 붙은 근거. 입력 원문이나 에이전트 응답 원본 같은 내부 자료는 뺀다.
 * Query Check는 주장을 `data`에 바로, 모니터링은 `data.claim` 안에 한 겹 더 넣어 준다.
 */
export function evidenceRows({ evidence }: BuilderReport): EvidenceRow[] {
  return (evidence ?? []).flatMap((item) => {
    if (item.kind !== 'diagnosis_claim') return []
    const inner = typeof item.data?.claim === 'object' ? item.data.claim : item.data
    const claim = typeof inner?.claim === 'string' ? inner.claim : null
    if (!claim) return []
    return [
      {
        ref: shortRef(item.id),
        source: inner?.source ? (EVIDENCE_SOURCE[inner.source] ?? inner.source) : DASH,
        claim,
        observedAt: item.observed_at ? formatDateTime(item.observed_at) : DASH,
      },
    ]
  })
}

/** 누가 진단했는지. 경로를 정한 에이전트(`route_source.agent`)를 따르고, 없으면 진입 경로로 본다 */
export function diagnosisAgent({ report }: ReportDetail) {
  const agent = report.route_source?.agent ?? (report.entry.type === 'incident' ? 'monitoring' : '')
  return agent === 'monitoring' ? '모니터링 에이전트' : 'Query Check 에이전트'
}

/** 확인하지 못한 항목, 수집 오류, 규칙 권고 */
export function noteFacts(report: BuilderReport): Fact[] {
  return [
    ...report.unverified.map((item, index): Fact => ({
      key: `unverified-${index}`,
      label: '미확인',
      labelTone: 'warn',
      value: item.message,
    })),
    ...report.dependency_errors.map((item, index): Fact => ({
      key: `error-${index}`,
      label: '수집 오류',
      labelTone: 'warn',
      value: item.message,
    })),
    ...report.rule_advisories.map(({ signal }, index): Fact => ({
      key: `advisory-${index}`,
      label: '규칙 권고',
      value: `${signalLabel(signal.code)}${signal.relation ? ` (${signal.relation})` : ''}`,
    })),
  ]
}

/** 참고한 튜닝 사례. 백엔드가 사례 저장소에서 읽은 `caseDetail`로 만들고, 없으면 빈 목록 */
export function caseFacts(detail: ReportDetail): Fact[] {
  const info = detail.caseDetail
  if (!info) return []
  const target = info.dbKey ?? (info.targetId === 'default' ? '기본 대상' : info.targetId)
  const facts: (Fact | null)[] = [
    info.approvalStatus && info.approvalStatus !== 'approved'
      ? {
          label: '승인 상태',
          labelTone: 'warn',
          value: '보고서를 만든 뒤 승인이 바뀜',
          verdict: { text: info.approvalStatus, tone: 'warn' },
        }
      : null,
    info.strategy ? { label: '방식', value: info.strategy, mono: true } : null,
    info.explanation ? { label: '한 일', value: info.explanation } : null,
    info.originalMs != null && info.tunedMs != null
      ? {
          label: '당시 효과',
          value: `${formatMs(info.originalMs)} → ${formatMs(info.tunedMs)}`,
          mono: true,
        }
      : null,
    info.bottlenecks.length > 0 ? { label: '같은 병목', value: info.bottlenecks.join(', ') } : null,
    target ? { label: '사례 DB', value: target, mono: true } : null,
    info.retrievalScore != null
      ? { label: '유사도', value: `${Math.round(info.retrievalScore * 100)}%`, mono: true }
      : null,
  ]
  return facts.filter((fact) => fact !== null)
}

/** 사례 구역 제목 옆 한 줄: 승인자와 승인일. 둘 다 없으면 null */
export function caseAside(detail: ReportDetail): string | null {
  const info = detail.caseDetail
  if (!info) return null
  const parts = [
    info.approvedBy && `${info.approvedBy} 승인`,
    info.approvedAt && formatDateTime(info.approvedAt).slice(0, 10),
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(', ') : null
}

export interface AffectedQuery {
  name: string
  claim: string
  /** 펼쳐 볼 원문. 없으면 null */
  sql: string | null
  /** 원문 종류 배지. `대표 문장`(NORMALIZED)·`입력 원문`(INPUT). 실제 문장은 배지 없음 */
  sqlBadge: string | null
  verdict: { text: string; tone: Tone }
}

/** SQL 앞부분을 이름 대신 쓸 때의 길이 */
const SQL_NAME_LENGTH = 60

function sqlHead(sql: string): string {
  const flat = sql.replace(/\s+/g, ' ').trim()
  return flat.length > SQL_NAME_LENGTH ? `${flat.slice(0, SQL_NAME_LENGTH)}…` : flat
}

const SQL_BADGE: Record<string, string | null> = {
  EXAMPLE: null,
  NORMALIZED: '대표 문장',
  INPUT: '입력 원문',
}

/**
 * 영향받는 기존 쿼리. 확인이 필요한 쿼리를 위에 둔다.
 *
 * 이름·설명·원문은 서버가 채운 `queries`(role AFFECTED)에서 `queryId`로 찾는다(#180).
 * queryid 숫자는 이름으로 쓰지 않는다. 이름이 없으면 SQL 앞부분, 그것도 없으면 설명을 이름 자리에 둔다.
 * 모두 "이름 없음"이면 줄끼리 구분되지 않는다. 설명도 없을 때만 "이름 없음"이다.
 */
export function affectedQueries({ report, queries }: ReportDetail): AffectedQuery[] {
  const byId = new Map(
    (queries ?? [])
      .filter((query) => query.role === 'AFFECTED' && query.queryId)
      .map((query) => [query.queryId, query]),
  )
  return report.impact.affected_queries
    .map((item): AffectedQuery => {
      const found = item.queryid ? byId.get(item.queryid) : undefined
      const sql = found?.sql ?? null
      const claim = found?.description ?? item.claim
      const name = found?.name ?? (sql ? sqlHead(sql) : null)
      return {
        name: name ?? (claim || '이름 없음'),
        // 설명을 이름 자리에 올렸으면 아래에 다시 적지 않는다
        claim: name ? claim : '',
        sql,
        sqlBadge: sql && found?.sqlKind ? (SQL_BADGE[found.sqlKind] ?? null) : null,
        verdict:
          item.concern === 'none'
            ? { text: '영향 없음', tone: 'muted' }
            : { text: '확인 필요', tone: 'bad' },
      }
    })
    .sort((a, b) => Number(a.verdict.tone === 'muted') - Number(b.verdict.tone === 'muted'))
}

/**
 * 다음 단계 (후보 없음). 선행 진단의 판정(`next_route`)마다 할 일이 달라서 나눈다(#108).
 * 운영 조치 판정인데 "SQL을 고침"으로 안내하면 엉뚱한 일을 시키게 된다.
 *
 * | `next_route` | 분석 화면 판정 | 다음 단계 |
 * | --- | --- | --- |
 * | `tuning_agent` | FIX | DBA가 SQL을 직접 고침 |
 * | `ops_report` | OPS_ACTION | DBA가 권장 조치를 검토·적용 |
 * | `human_review` | NEEDS_REVIEW | DBA가 근거를 보고 판단 |
 * | `closed` | 정상(Query Check `no_issue`) | 조치 불필요 |
 *
 * 판정을 모르면(`null`) 예전처럼 SQL 튜닝으로 안내한다.
 */
export function nextSteps(report: BuilderReport): Fact[] {
  switch (report.next_route) {
    case 'ops_report':
      return [
        { label: '운영 조치', value: 'DBA가 권장 조치(인덱스·통계·설정)를 검토·적용' },
        { label: '다시 분석', value: '조치를 적용한 뒤 효과 확인' },
      ]
    case 'human_review':
      return [
        { label: 'DBA 검토', value: 'DBA가 근거를 보고 판단' },
        { label: '다시 분석', value: '근거(실측·통계)를 보강한 뒤' },
      ]
    // 문제없음 판정이다. SQL을 고치라고 안내하면 안 된다
    case 'closed':
      return [
        { label: '조치 불필요', value: '병목이 보이지 않아 지금은 고칠 것이 없음' },
        { label: '다시 분석', value: '데이터나 호출량이 크게 늘어난 뒤' },
      ]
    default:
      return [
        { label: 'DBA 튜닝', value: 'DBA가 SQL을 직접 고침. 승인되면 사례로 저장' },
        { label: '다시 분석', value: '스키마나 통계가 바뀌거나 새 사례가 등록된 뒤' },
      ]
  }
}

/**
 * 조치 종류 (`ops_actions.items[].kind`). 모르는 값은 `기타`.
 * Query Check가 쓰는 값은 index·statistics·configuration·schedule·investigation·other다
 * (DBDP-Agent `query_check/core/report.py` `ACTION_KINDS`).
 */
const ACTION_KIND_LABELS: Record<string, string> = {
  index: '인덱스',
  statistics: '통계',
  stats: '통계',
  config: '설정',
  configuration: '설정',
  capacity: '부하·용량',
  schedule: '실행 시간',
  vacuum: 'VACUUM',
  investigation: '조사',
  other: '기타',
}

/** 조치 위험도 (`risk`) */
const ACTION_RISK: Record<string, { text: string; tone: Tone }> = {
  low: { text: '위험 낮음', tone: 'muted' },
  medium: { text: '위험 중간', tone: 'warn' },
  high: { text: '위험 높음', tone: 'bad' },
}

/**
 * 권장 조치 (`ops_actions`). 화면과 PDF가 같이 쓴다(#108).
 * - 해당 없음(`not_applicable`)이거나 수집됐는데 항목이 없으면 null: 구역을 숨긴다
 * - 미수집·수집 실패면 그 사실 한 줄
 * - 항목마다 종류, 조치 내용, 위험도
 */
export function opsActionFacts(report: BuilderReport): Fact[] | null {
  const { ops_actions: section } = report
  if (section.status === 'not_applicable') return null
  const missing = missingFact('권장 조치', section)
  if (missing) return [missing]
  if (section.items.length === 0) return null
  return section.items.map((item, index) => {
    const risk = item.risk ? ACTION_RISK[item.risk] : undefined
    return {
      key: `ops-${index}`,
      label: (item.kind && ACTION_KIND_LABELS[item.kind]) ?? '기타',
      value: item.action,
      ...(risk && { verdict: risk }),
    }
  })
}

/**
 * 측정 방식과 유의사항. 화면의 "측정 방식 보기"와 PDF 아래 유의사항이 같이 쓴다.
 * 측정 횟수·해시 비교·유사도 기준처럼 API가 보장하지 않는 값은 적지 않는다.
 */
export function methodFacts(hasCandidate: boolean): Fact[] {
  return hasCandidate
    ? [
        {
          label: '실행시간',
          value: '스테이징 DB에서 실행해 잰 값입니다. 추정값과 실측값을 구분해 표시합니다.',
        },
        { label: '한계', value: '스테이징은 운영보다 데이터 규모가 작고 동시 부하가 없습니다.' },
        {
          label: '재작성 SQL',
          value:
            'AI가 과거 DBA 튜닝 사례를 참고해 만든 후보입니다. 실행 결과의 정확성은 위 검증 범위 안에서만 확인했습니다.',
        },
        {
          label: '참고 사례',
          value: '승인된 과거 튜닝 사례만 씁니다. 비슷한 사례라도 같은 효과를 보장하지 않습니다.',
        },
        {
          label: '결과 동일',
          value: '결과 비교를 수행한 경우, 동일성 판단은 비교에 사용한 데이터 범위에 한정됩니다.',
        },
        { label: '영향 쿼리', value: '같은 테이블을 쓰는 자주 실행되는 쿼리만 표시합니다.' },
        {
          label: '결정의 효력',
          value:
            '승인은 DBA가 채택했다는 기록입니다. 승인 전에는 어떤 변경도 운영 DB에 반영되지 않습니다.',
        },
      ]
    : [
        {
          label: '후보 없음',
          value:
            '같은 대상에 적용할 수 있는 유효한 DBA 승인 사례가 없으면 후보를 만들지 않습니다. 만료, 철회된 사례는 쓰지 않습니다.',
        },
        {
          label: '다른 테이블 사례',
          value:
            '구조가 비슷해도 자동으로 재사용하지 않습니다. DBA가 튜닝할 때 참고 자료로만 볼 수 있습니다.',
        },
        {
          label: '실행시간',
          value: '스테이징 DB에서 실행해 잰 값입니다. 동시 부하의 영향은 포함하지 않습니다.',
        },
        {
          label: 'DBA 튜닝',
          value:
            '요청하면 DBA 보고서에 튜닝 대기로 올라갑니다. 승인된 결과는 이후 분석의 사례로 쓰입니다.',
        },
        {
          label: '다시 분석',
          value: '새 승인 사례가 등록되면 같은 쿼리를 다시 분석해 후보를 만들 수 있습니다.',
        },
      ]
}

/** 결정 전에 다시 볼 것 한 가지. `anchor`는 그 내용이 있는 구역의 id */
/**
 * 검증 결과 가운데 통과하지 못한 칸 수. 실패·확인 필요(`failed`)와 미수집·미확인·판단 불가(`unknown`)로 나눈다.
 * 해당 없음과 참고(측정 조건)는 걸린 것이 아니라 세지 않는다.
 * 후보가 없으면 검증할 대상도 검증 결과 구역도 없으므로 둘 다 0이다.
 */
export function verificationOpen(detail: ReportDetail) {
  if (!detail.report.rewrite.candidate) return { failed: 0, unknown: 0 }
  const verdicts = verificationFacts(detail).flatMap((fact) => (fact.verdict ? [fact.verdict] : []))
  return {
    failed: verdicts.filter((verdict) => verdict.tone === 'bad').length,
    unknown: verdicts.filter(
      (verdict) =>
        (verdict.tone === 'warn' || verdict.tone === 'muted') &&
        verdict.text !== '참고' &&
        verdict.text !== '해당 없음',
    ).length,
  }
}

export interface Caution {
  text: string
  anchor: 'verification' | 'affected' | 'notes' | null
  /** 결정을 가르는 문제면 `bad`, 알고 넘어가면 되는 것은 `plain` */
  tone: 'bad' | 'plain'
}

/**
 * 결정 전에 확인할 것을 한 줄로 모은다: 목표를 넘는 후보, 통과가 아닌 검증 항목, 확인이 필요한 기존 쿼리,
 * 확인하지 못한 항목과 수집 오류. 각각 다른 구역에 흩어져 있어 맨 위에서는 "통과"만 보이기 때문이다.
 * 새 판단을 더하지 않고, 아래 구역에 이미 있는 판정을 세기만 한다.
 */
export function cautions(detail: ReportDetail): Caution[] {
  const { report } = detail
  const items: Caution[] = []
  if (report.rewrite.candidate) {
    const target = latencyTarget(detail)
    const after = report.performance.candidate_ms
    if (target && after !== null && after > target.ms) {
      items.push({ text: '후보가 목표 시간 초과', anchor: null, tone: 'bad' })
    }
    for (const fact of verificationFacts(detail)) {
      const tone = fact.verdict?.tone
      if (fact.missing || tone === 'bad' || tone === 'warn') {
        items.push({
          text: `${fact.label} ${fact.verdict?.text ?? ''}`.trim(),
          anchor: 'verification',
          tone: tone === 'bad' ? 'bad' : 'plain',
        })
      }
    }
  }
  const affected = affectedQueries(detail).filter((query) => query.verdict.tone === 'bad').length
  if (affected > 0)
    items.push({ text: `기존 쿼리 확인 필요 ${affected}건`, anchor: 'affected', tone: 'bad' })
  if (report.unverified.length > 0) {
    items.push({ text: `미확인 ${report.unverified.length}건`, anchor: 'notes', tone: 'plain' })
  }
  if (report.dependency_errors.length > 0) {
    items.push({
      text: `수집 오류 ${report.dependency_errors.length}건`,
      anchor: 'notes',
      tone: 'bad',
    })
  }
  // 문제를 앞에 둔다
  return items.sort((a, b) => Number(a.tone === 'plain') - Number(b.tone === 'plain'))
}
