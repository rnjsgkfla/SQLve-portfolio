import { nodeSqlLinks } from '@/lib/planSqlLinks'
import { formatSqlForDisplay } from '@/lib/sqlDisplay'
import type { components } from '@/api/schema'
import type {
  AnalysisCandidate,
  AnalysisCheck,
  AnalysisDecision,
  AnalysisMetrics,
  AnalysisRequest,
  AnalysisResult,
  AnalysisVerdict,
  CandidateMetrics,
  PlanNode,
  PlanNodeIssue,
} from '@/api/types'
import { formatBytes, formatExecTime, formatQError } from '@/components/analysis/analysisFormat'
import {
  ANALYSIS_POLICIES,
  type AnalysisPolicy,
  DEFAULT_POLICY_ID,
} from '@/constants/analysisPolicies'

export type AnalysisDetail = components['schemas']['AnalysisDetailResponse']
export type PlanView = components['schemas']['PlanView']
type ApiPlanNode = components['schemas']['PlanNode']
type PlanSummary = components['schemas']['PlanSummary']
type AiSignal = components['schemas']['AiSignal']

/** PostgreSQL 블록 크기 (byte). 백엔드는 블록 수만 주므로 용량은 8 KB로 환산한다 */
const BLOCK_BYTES = 8192

/**
 * 실행계획 노드 색 기준 (와이어프레임 v7, #161). 전체 실행시간 중 그 노드 비중(%)이
 * 50 이상이면 병목(`TIME`, 빨강), 20 이상이면 주의(`WARNING`, 주황)다.
 */
const TIME_ISSUE_PERCENT = 50
export const WARNING_ISSUE_PERCENT = 20

/**
 * AI 판정 → 화면 판정.
 *
 * 백엔드 판정은 넷이고(`NORMAL`·`FIX`·`OPS_ACTION`·`NEEDS_REVIEW`) 화면은 둘뿐이라
 * (`OK`·`NEEDS_IMPROVEMENT`) 여기서 합친다.
 *
 * | 백엔드 | 뜻 | 화면 |
 * | --- | --- | --- |
 * | `NORMAL` | 개선 불필요 | `OK` |
 * | `FIX` | 쿼리 재작성 권고 | `NEEDS_IMPROVEMENT` |
 * | `OPS_ACTION` | 운영 조치 우선 | `NEEDS_IMPROVEMENT` |
 * | `NEEDS_REVIEW` | 근거 부족, 사람 검토 | `NEEDS_IMPROVEMENT` |
 *
 * **`NORMAL`만 `OK`로 본다.** 모르는 판정이 생겨도 "정상"으로 흘리지 않기 위해서다.
 * 화면이 `OK`면 실행계획 트리와 병목 원인을 아예 그리지 않으므로, 잘못 `OK`로 떨어지면
 * AI가 찾은 근거가 통째로 사라진다. 반대로 틀리면 "개선 필요"로 한 번 더 보게 될 뿐이다.
 *
 * `FIX`·`OPS_ACTION`·`NEEDS_REVIEW`는 할 일이 달라서 세부 판정(`toDecision`)으로 따로 남기고,
 * 후보가 없을 때의 문구를 나눈다(#97). 백엔드는 `FIX`일 때만 Rewrite를 부르므로, 다른 판정에서
 * "유사한 튜닝 사례가 없다"고 쓰면 사례를 찾아본 것처럼 잘못 읽힌다.
 */
function toVerdict(verdict: string): AnalysisVerdict {
  return verdict === 'NORMAL' ? 'OK' : 'NEEDS_IMPROVEMENT'
}

/**
 * `개선 필요`의 세부 판정. 정상이면 null.
 * 모르는 판정은 `NEEDS_REVIEW`(사람 검토)로 본다. `FIX`로 두면 사례를 찾아본 것처럼 보이기 때문이다.
 */
function toDecision(verdict: string): AnalysisDecision | null {
  if (verdict === 'NORMAL') return null
  if (verdict === 'FIX' || verdict === 'OPS_ACTION') return verdict
  return 'NEEDS_REVIEW'
}

/**
 * Rewrite(재작성 후보 찾기)를 했는지. 백엔드는 `FIX`일 때만 Rewrite를 부르고, 세부 판정이 없으면 `FIX`로 본다
 */
export function rewriteAttempted(decision: AnalysisDecision | null | undefined) {
  return (decision ?? 'FIX') === 'FIX'
}

/** 백엔드 경고 코드 → 화면 문구. 여기 없는 코드는 `warningLabel`이 `기타 패턴`으로 보여 준다 */
const WARNING_LABELS: Record<string, string> = {
  SLA_EXCEEDED: '실행시간 기준 초과',
  DISK_SORT: '디스크 정렬',
  HASH_MULTI_BATCH: '해시 다중 배치',
  TEMP_IO: '임시 파일 I/O',
  ROW_ESTIMATE_OFF: '행 수 추정 오류',
  SEQ_SCAN_LARGE: '대용량 순차 스캔',
  ROWS_REMOVED_HIGH: '필터로 버린 행 많음',
  WORKERS_NOT_LAUNCHED: '병렬 워커 미실행',
}

/** 목록에 없는 경고 코드를 보여 줄 문구 */
const UNKNOWN_WARNING_LABEL = '기타 패턴'

/**
 * 경고 코드를 화면 문구로. 목록에 없는 코드(예: AI 진단이 만든 `AGGREGATE_BEFORE_LIMIT`)는
 * `AGGREGATE_BEFORE_LIMIT`처럼 코드 그대로 두지 않고 `기타 패턴`으로 보여 준다(#97).
 * 빈 코드는 빈 문자열이다 (부르는 쪽이 걸러 낸다).
 */
export function warningLabel(code: string) {
  if (!code) return ''
  return WARNING_LABELS[code] ?? UNKNOWN_WARNING_LABEL
}

/**
 * 백엔드의 합계 값(loops를 곱한 값)을 조회 1회 평균으로 나눈다. 값이 없으면 null.
 *
 * 백엔드는 `actualRows`, `rowsRemovedByFilter`를 loops 합계로 주고 `planRows`는 1회 기준으로 준다.
 * `actualRows`는 스펙 설명에, `rowsRemovedByFilter`는 백엔드 코드에 근거가 있다
 * (DBDP-Server `PlanConverter`가 `timesLoops(n, "Rows Removed by Filter", loops)`로 곱한다).
 * 화면(추정 → 실제, 조회마다 평균)과 q-error는 1회 기준끼리 비교해야 한다.
 */
function perLoop(total: number | null | undefined, loops: number | undefined) {
  if (total == null) return null
  return total / Math.max(loops ?? 1, 1)
}

/** 조회 1회 기준 실제 행 수와 예상 행 수가 몇 배 차이 나는지 (q-error). 실측이 없으면 null */
function qError(node: ApiPlanNode) {
  const actualPerLoop = perLoop(node.actualRows, node.loops)
  if (actualPerLoop == null || node.planRows == null) return null
  const actual = Math.max(actualPerLoop, 1)
  const estimated = Math.max(node.planRows, 1)
  return Math.max(actual, estimated) / Math.min(actual, estimated)
}

/** 중첩 트리를 위에서부터 차례로 펼친다 (부모 id를 함께 남긴다) */
function flatten(root: ApiPlanNode | undefined) {
  const out: { node: ApiPlanNode; parentId: number | null }[] = []
  const walk = (node: ApiPlanNode, parentId: number | null) => {
    out.push({ node, parentId })
    for (const child of node.children ?? []) walk(child, node.id ?? null)
  }
  if (root) walk(root, null)
  return out
}

/** 실측 계획 노드의 강조. 시간 비중이 병목 기준 이상이면 `TIME`, 주의 기준 이상이면 `WARNING` */
function timeIssue(timePercent: number): PlanNodeIssue | null {
  if (timePercent >= TIME_ISSUE_PERCENT) return 'TIME'
  if (timePercent >= WARNING_ISSUE_PERCENT) return 'WARNING'
  return null
}

/** 노드 대상: `store_sales ss`, 인덱스 스캔이면 인덱스 이름, CTE면 CTE 이름 */
function nodeTarget(node: ApiPlanNode) {
  if (node.relationName) {
    return node.alias && node.alias !== node.relationName
      ? `${node.relationName} ${node.alias}`
      : node.relationName
  }
  return node.cteName ?? node.indexName ?? node.subplanName ?? null
}

/**
 * 백엔드 실행계획 트리(`PlanView`)를 화면의 펼친 노드 목록으로 바꾼다.
 *
 * - 강조: 백엔드가 고른 가장 느린 노드(`summary.slowestNodeId`)나 전체 실행시간 중 비중이 50% 이상이면
 *   `TIME`(병목), 20% 이상이면 `WARNING`(주의).
 *   행 수 추정 오류(`ROW_ESTIMATE_OFF`) 같은 경고는 색으로 따로 칠하지 않고 노드 설명과 병목 패턴에 남긴다
 * - 우선 확인 순서: 강조한 노드를 시간 비중이 큰 순으로 1번부터
 * - 예상 계획(실측 없음)이면 시간이 없어 `timePercent` 자리에 예상 비용 비중(`costPercent`)을 넣고,
 *   실행시간 병목(`TIME`)으로 칠하지 않는다. 우선 확인 1번만 비용이 가장 큰 노드에 붙인다
 * - 노드 아래 한 줄: AI 진단 근거(`signals[].detail`)가 그 노드를 가리키면 그 문장, 없으면 경고 이름
 * - 노드–SQL 연결(`sqlLinks`)은 백엔드 위치(`sqlSpans`)로 만든다. 없으면(후보 계획) SQL AST로 찾는다
 */
export function toPlanNodes(
  planView: PlanView | null,
  signals: AiSignal[] = [],
  sql = '',
): PlanNode[] {
  if (!planView?.root) return []
  const sqlLinks = nodeSqlLinks(planView.root, sql)
  const estimated = planKind(planView) === 'estimated'
  // 분석 화면이 처음 보여 주는 병목 노드라 비중이 낮아도 병목으로 칠한다
  const slowestId = planView.summary?.slowestNodeId ?? null

  const nodes = flatten(planView.root).map(({ node, parentId }): PlanNode => {
    const patterns = (node.warnings ?? []).map(warningLabel)
    const timePercent = (estimated ? node.costPercent : node.timePercent) ?? 0
    const issue = estimated ? null : node.id === slowestId ? 'TIME' : timeIssue(timePercent)
    const signal = signals.find((item) => item.nodeId != null && item.nodeId === node.id)
    const actualPerLoop = perLoop(node.actualRows, node.loops)
    const removedPerLoop = perLoop(node.rowsRemovedByFilter, node.loops)
    return {
      id: String(node.id),
      parentId: parentId === null ? null : String(parentId),
      type: node.subplanName ? `${node.nodeType} (${node.subplanName})` : (node.nodeType ?? '?'),
      target: nodeTarget(node),
      selfTimeMs: node.selfTimeMs ?? 0,
      timePercent,
      loops: node.loops ?? 1,
      rowsRemovedPerLoop: removedPerLoop === null ? null : Math.round(removedPerLoop),
      estimatedRows: node.planRows ?? 0,
      actualRows: actualPerLoop === null ? null : Math.round(actualPerLoop),
      issue,
      priority: null,
      note: signal?.detail ?? (patterns.length > 0 ? patterns.join(', ') : null),
      patterns,
      sqlLinks: sqlLinks.get(node.id!) ?? [],
      indexName: node.indexName ?? null,
      filter: node.filter ?? null,
      indexCond: node.indexCond ?? null,
      rowEstimateRatio: node.rowEstimateRatio ?? null,
      sharedHitBlocks: node.sharedHitBlocks ?? null,
      sharedReadBlocks: node.sharedReadBlocks ?? null,
    }
  })

  if (estimated) {
    const costliest = nodes.reduce<PlanNode | null>(
      (best, node) => (best === null || node.timePercent > best.timePercent ? node : best),
      null,
    )
    if (costliest) costliest.priority = 1
    return nodes
  }

  nodes
    .filter((node) => node.issue !== null)
    .sort((a, b) => b.timePercent - a.timePercent)
    .forEach((node, index) => {
      node.priority = index + 1
    })
  return nodes
}

/** 실측 계획인지 예상 계획인지. 예상 계획은 실측값(`actualRows`, `timePercent`)이 모두 null이다 */
export function planKind(planView: PlanView | null): 'measured' | 'estimated' {
  const root = planView?.root
  return root && root.actualRows == null && root.timePercent == null ? 'estimated' : 'measured'
}

/**
 * 계획 전체에서 가장 큰 q-error. 실측 행 수가 있는 노드가 없으면(계획을 못 받았거나 예상 계획) null.
 * 원본과 후보 계획에 같은 방식으로 쓴다.
 */
function planMaxQError(planView: PlanView | null) {
  const qErrors = flatten(planView?.root)
    .map(({ node }) => qError(node))
    .filter((value): value is number => value !== null)
  return qErrors.length > 0 ? Math.max(...qErrors) : null
}

/** 원본 쿼리 지표. 실측 요약이 없으면(실측 건너뜀) 예상 요약으로 채운다 */
function toBaseline(summary: PlanSummary | undefined, planView: PlanView | null): AnalysisMetrics {
  const diskReadBlocks = summary?.sharedReadBlocks ?? 0
  return {
    execMs: summary?.executionTimeMs ?? 0,
    maxQError: planMaxQError(planView),
    diskReadBlocks,
    diskReadBytes: diskReadBlocks * BLOCK_BYTES,
    bufferHitBlocks: summary?.sharedHitBlocks ?? 0,
  }
}

/** 정상 판정 `분석 결과`의 첫 칸. 화면은 이 칸의 `ok`로 실행시간이 기준 안인지 본다 */
export const EXEC_TIME_CHECK_LABEL = '실행시간'
const CHECK_LABELS = [EXEC_TIME_CHECK_LABEL, '최대 추정 오차', 'DB 디스크 읽기']
/** 읽은 블록 중 메모리 캐시(버퍼)에서 찾은 비율이 이 값(%) 이상이면 `대부분 메모리 캐시에서 읽었어요` */
const CACHE_MOSTLY_PERCENT = 50

/** 실측을 건너뛰었을 때 지표 자리에 쓰는 문구 */
export const UNMEASURED_LABEL = '측정 안 됨'

/**
 * 실측을 건너뛴 이유. 실측 요약이 있으면 null.
 * 백엔드는 실측 단계(`PLAN_MEASURED`)를 SKIPPED로 남기며 이유를 메시지에 적는다
 * (예: 시간 초과, 운영 DB는 실측하지 않음).
 */
function unmeasuredReason(detail: AnalysisDetail) {
  if (detail.measuredSummary) return null
  const skipped = detail.stages?.find(
    (stage) => stage.stage === 'PLAN_MEASURED' && stage.status === 'SKIPPED',
  )
  return skipped?.message || '실측을 하지 않아 예상 실행계획으로 진단했습니다.'
}

/**
 * 판정이 정상일 때 항목별 표시 (와이어프레임 `05 SQL 분석 (판정: 정상)`의 세 칸).
 *
 * 판정은 AI가 하므로 값이 정책 기준을 넘을 수 있다. 설명 문구는 값을 기준과 비교해 만들고,
 * 기준을 넘은 항목은 `ok: false`로 두어 `양호`를 붙이지 않는다.
 */
function toChecks(
  baseline: AnalysisMetrics,
  policy: AnalysisPolicy,
  unmeasured: string | null,
): AnalysisCheck[] {
  if (unmeasured) {
    return CHECK_LABELS.map((label) => ({
      label,
      value: UNMEASURED_LABEL,
      description: unmeasured,
      ok: false,
    }))
  }

  const withinTime = baseline.execMs <= policy.slowThresholdSec * 1000
  const qErrorOk = baseline.maxQError !== null && baseline.maxQError <= policy.maxEstimateErrorRatio
  const totalBlocks = baseline.diskReadBlocks + baseline.bufferHitBlocks
  const hitPercent =
    totalBlocks > 0 ? Math.round((baseline.bufferHitBlocks / totalBlocks) * 100) : null

  const blocks = `${baseline.diskReadBlocks.toLocaleString('ko-KR')} 블록`
  const [execLabel, qErrorLabel, diskLabel] = CHECK_LABELS

  // 문구는 와이어프레임 v7 `SQL 분석 - 정상`의 `분석 결과` 세 칸과 같다
  return [
    {
      label: execLabel,
      value: formatExecTime(baseline.execMs),
      description: withinTime
        ? `판정 기준 ${policy.slowThresholdSec} s 이내예요`
        : `판정 기준 ${policy.slowThresholdSec} s를 넘었어요`,
      ok: withinTime,
    },
    {
      label: qErrorLabel,
      value: baseline.maxQError === null ? '—' : `${formatQError(baseline.maxQError)}배`,
      description:
        baseline.maxQError === null
          ? '실측 행 수가 없어 계산하지 못했어요'
          : qErrorOk
            ? '행 수 추정이 실제와 비슷해요'
            : '행 수 추정이 실제와 많이 달라요',
      ok: qErrorOk,
    },
    {
      label: diskLabel,
      value: formatBytes(baseline.diskReadBytes),
      description:
        hitPercent === null
          ? '읽은 블록이 없어요'
          : hitPercent >= CACHE_MOSTLY_PERCENT
            ? `${blocks}이고, 대부분 메모리 캐시에서 읽었어요`
            : `${blocks}이고, 대부분 디스크에서 읽었어요`,
    },
  ]
}

type RewriteView = NonNullable<AnalysisDetail['rewrite']>
type CandidateEvidence = Pick<RewriteView, 'verification' | 'performance'>

type CandidatePerformance = RewriteView['performance']

/** Rewrite가 원본과 후보 실행시간을 모두 쟀으면 그 두 값. 못 쟀으면 null */
function measuredTimes(performance: CandidatePerformance | undefined) {
  if (performance?.status !== 'measured' || !performance.originalMs || !performance.candidateMs) {
    return null
  }
  return { originalMs: performance.originalMs, candidateMs: performance.candidateMs }
}

const VERIFICATION_METHODS: Record<string, string> = {
  result_comparison: '스테이징에서 원본과 결과 비교',
  rule_proof: '규칙 증명',
  formal_proof: '형식 증명',
}

/** Rewrite 검증 결과를 한 줄로: `결과 동일, 스테이징에서 원본과 결과 비교, 원본 120 ms → 후보 30 ms` */
function verificationText({ verification, performance }: CandidateEvidence): string | null {
  const parts: string[] = []
  if (verification?.semantics === 'passed') parts.push('결과 동일')
  else if (verification?.semantics === 'failed') parts.push('결과 다름')
  else if (verification) parts.push('결과 비교 미확인')
  const method = verification?.method && VERIFICATION_METHODS[verification.method]
  if (method) parts.push(method)
  const times = measuredTimes(performance)
  if (times) {
    parts.push(`원본 ${Math.round(times.originalMs)} ms → 후보 ${Math.round(times.candidateMs)} ms`)
  }
  return parts.length > 0 ? parts.join(', ') : null
}

/**
 * 결과 비교에서 원본과 다르다고 나왔는지. Rewrite는 이런 후보를 `CANDIDATE_REJECTED`로 버리지만, 혹시 후보가
 * 내려오면 빠른 개선안처럼 보이지 않게 후보에서 빼고 `resultDiffers`로 알린다.
 */
function resultDiffers(rewrite: RewriteView): boolean {
  return rewrite.verification?.semantics === 'failed'
}

/**
 * 후보 지표. 백엔드가 후보를 원본과 같은 방식(EXPLAIN ANALYZE)으로 실측한 요약(`proposal.measuredSummary`)이
 * 있으면 그 값으로 네 지표를 채운다. 원본 `measuredSummary`와 형식이 같아 같은 필드끼리 비교한다.
 * 최대 추정 오차는 후보 계획 트리를 받은 뒤(`withCandidatePlan`) 채운다.
 *
 * 요약이 없으면 Rewrite가 잰 실행시간(`performance.candidateMs`)만 쓰고, 그것도 없으면 null(실측 없음)이다.
 */
export function candidateMetrics(
  summary: PlanSummary | null | undefined,
  performance: CandidatePerformance | null | undefined,
  /** 실측 계획의 최대 q-error. 분석 화면은 후보 계획을 받은 뒤 채우고, 보고서는 서버 값을 넘긴다 */
  maxQError: number | null = null,
): CandidateMetrics | null {
  if (summary && typeof summary.executionTimeMs === 'number') {
    const diskReadBlocks = summary.sharedReadBlocks ?? null
    return {
      execMs: summary.executionTimeMs,
      diskReadBlocks,
      diskReadBytes: diskReadBlocks === null ? null : diskReadBlocks * BLOCK_BYTES,
      bufferHitBlocks: summary.sharedHitBlocks ?? null,
      maxQError,
    }
  }
  const candidateMs = performance?.status === 'measured' ? performance.candidateMs : undefined
  if (typeof candidateMs !== 'number' || !Number.isFinite(candidateMs) || candidateMs < 0) {
    return null
  }
  return {
    execMs: candidateMs,
    diskReadBlocks: null,
    diskReadBytes: null,
    bufferHitBlocks: null,
    maxQError,
  }
}

export function toCandidates(rewrite: AnalysisDetail['rewrite']): AnalysisCandidate[] {
  if (!rewrite) return []
  const entries = rewrite.candidates?.length
    ? rewrite.candidates.filter((entry) => entry.verification?.semantics === 'passed')
    : [
        {
          proposal: rewrite.candidate,
          verification: rewrite.verification,
          performance: rewrite.performance,
        },
      ]
  const candidates: AnalysisCandidate[] = []
  for (const entry of entries) {
    const { proposal, verification, performance } = entry
    if (!proposal?.sql || verification?.semantics === 'failed') continue
    // 백엔드 실측 요약이 있으면 배수는 화면이 원본 ÷ 후보로 계산한다(같은 측정끼리 비교).
    // 없을 때만 Rewrite가 잰 원본/후보 시간으로 배수를 둔다
    const times = proposal.measuredSummary ? null : measuredTimes(performance)
    const speedup = times ? times.originalMs / times.candidateMs : null
    candidates.push({
      id: String.fromCharCode(65 + candidates.length),
      candidateId: proposal.candidateId ?? String(candidates.length + 1),
      planAvailable: proposal.planAvailable ?? false,
      name: proposal.caseId ? `승인 사례 ${proposal.caseId} 적용` : '승인 사례 적용',
      verified: rewrite.status === 'candidate_ready' && verification?.semantics === 'passed',
      metrics: candidateMetrics(proposal.measuredSummary, performance),
      speedup,
      affectedQueries: [],
      sql: proposal.sql,
      effect: proposal.reason ?? '',
      verification: verificationText(entry),
    })
  }
  return candidates
}

/**
 * 후보 실측 실행계획(`kind=candidate_measured`)을 후보에 붙인다. 계획이 없으면(null) 후보를 그대로 둔다.
 *
 * - 노드–SQL 연결은 화면 오른쪽(개선 SQL)에 보이는 정리된 후보 SQL 기준으로 만든다.
 *   백엔드는 후보 계획에 `sqlSpans`를 붙이지 않아(null) SQL AST로 찾는다. 나중에 붙이면 그 위치는
 *   정리 전 후보 SQL 기준이므로 이 함수의 SQL 기준과 맞춰야 한다(DBDP-Server#180)
 * - 최대 추정 오차는 원본과 같은 방식으로 노드의 실제/예상 행 수에서 계산한다
 */
export function withCandidatePlan(
  candidate: AnalysisCandidate,
  planView: PlanView | null,
): AnalysisCandidate {
  if (!planView?.root) return candidate
  const plan = toPlanNodes(planView, [], formatSqlForDisplay(candidate.sql))
  const maxQError = planMaxQError(planView)
  return {
    ...candidate,
    plan,
    metrics: candidate.metrics ? { ...candidate.metrics, maxQError } : candidate.metrics,
  }
}

/**
 * 백엔드 분석 상세와 실행계획을 분석 결과 화면이 쓰는 `AnalysisResult`로 바꾼다.
 *
 * - 판정: `FIX` → 개선 필요, `NORMAL` → 정상. 진단이 없으면 요약값으로 추정하지 않고 오류를 던진다
 *   (백엔드는 AI 진단이 실패하면 분석을 FAILED로 끝내므로 DONE인데 진단이 없으면 비정상 응답이다)
 * - 병목 원인: 진단 `reason` 문장과 근거 신호(`signals[].code`)를 태그로
 * - 개선 후보: 검증 단계에서 부른 Rewrite 결과(`detail.rewrite`)의 후보. 없으면 빈 목록 → `후보 없음` 화면이
 *   `rewrite.status`·`reasonCode`로 이유를 나눈다(#121)
 * - 쿼리 이름, 분석 대상 DB, 판정 기준은 백엔드에 없어 요청 때 화면에 있던 값을 쓴다
 * - 실측을 건너뛰었으면(시간 초과, 운영 DB) `unmeasuredReason`에 이유를 담는다. 이때 실측 지표는
 *   값이 없어 0으로 채워지므로 화면은 `측정 안 됨`으로 보여 줘야 한다
 */
export function toAnalysisResult(
  detail: AnalysisDetail,
  planView: PlanView | null,
  request: AnalysisRequest,
): AnalysisResult {
  const policy =
    ANALYSIS_POLICIES.find((item) => item.id === request.policyId) ??
    ANALYSIS_POLICIES.find((item) => item.id === DEFAULT_POLICY_ID)!
  const diagnosis = detail.diagnosis
  if (!diagnosis?.verdict) {
    throw new Error('AI 진단 결과가 없어 판정하지 못했습니다. 다시 분석해 주세요.')
  }
  const unmeasured = unmeasuredReason(detail)
  const baseline = toBaseline(detail.measuredSummary ?? detail.estimatedSummary, planView)
  const verdict = toVerdict(diagnosis.verdict)
  const ok = verdict === 'OK'
  const sql = detail.sql ?? request.sql
  const signals = diagnosis.signals ?? []
  const plan = ok ? [] : toPlanNodes(planView, signals, sql)
  // 병목 패턴은 노드의 patterns와 같은 문구여야 노드를 골랐을 때 맞춰 볼 수 있다.
  // 진단 근거 신호가 없으면 실행계획 경고를 모은다
  const signalTags = signals.map((item) => warningLabel(item.code ?? '')).filter(Boolean)
  const tags = [...new Set(signalTags.length > 0 ? signalTags : plan.flatMap((n) => n.patterns))]
  const summary = detail.measuredSummary ?? detail.estimatedSummary ?? planView?.summary ?? null
  return {
    id: detail.analysisId ?? '',
    databaseId: request.databaseId ?? detail.connectionId ?? null,
    queryName: request.queryName,
    sql,
    sqlMasked: detail.sqlMasked ?? Boolean(request.sqlRef),
    createdAt: detail.createdAt ?? new Date().toISOString(),
    slowThresholdSec: policy.slowThresholdSec,
    verdict,
    decision: toDecision(diagnosis.verdict),
    baseline,
    checks: ok ? toChecks(baseline, policy, unmeasured) : [],
    cause: ok
      ? null
      : { text: diagnosis.reason || '실행계획에서 개선이 필요한 지점을 찾았습니다.', tags },
    candidates: ok ? [] : toCandidates(detail.rewrite),
    rewrite: detail.rewrite?.status
      ? {
          status: detail.rewrite.status,
          reasonCode: detail.rewrite.reasonCode ?? null,
          errorCode: detail.rewrite.errorCode ?? null,
          resultDiffers: resultDiffers(detail.rewrite),
        }
      : null,
    plan,
    unmeasuredReason: unmeasured,
    planKind: planKind(planView),
    title: detail.title ?? null,
    slowestNodeId: summary?.slowestNodeId != null ? String(summary.slowestNodeId) : null,
  }
}
