import type { BuilderReport, ReportCandidate, ReportDetail } from '@/api/report'
import type { CandidateMetrics } from '@/api/types'
import { candidateMetrics } from '@/api/analysisAdapter'

/**
 * 개선 후보가 여러 개인 보고서 (DBDP-Server #260).
 *
 * DBA가 보고서 안에서 후보를 바꿔 보며 하나를 고른다. 후보를 바꾸면 후보마다 다른 값(SQL 변경, 검증 결과,
 * 실행시간, 참고한 튜닝 사례, 영향받는 기존 쿼리)만 바뀌고 진단·병목·근거는 그대로다.
 * 화면 구역은 그대로 두고, 고른 후보로 바꾼 보고서(`withCandidate`)를 그리게 한다.
 */

/** 대표 후보 ID. 보고서 본문(`report`)이 곧 이 후보다 */
const PRIMARY = '1'

/** 후보 이름. 백엔드 후보 ID("1", "2" …)가 아니라 `candidates` 순서대로 A, B, C (SQL 분석 화면과 같다) */
export function candidateLabel(index: number) {
  return `후보 ${String.fromCharCode(65 + index)}`
}

/** 결정 이력 등에서 후보 ID로 이름을 찾는다. 목록에 없으면 null */
export function candidateLabelOf(detail: ReportDetail, candidateId: string | null | undefined) {
  if (!candidateId) return null
  const index = (detail.candidates ?? []).findIndex((item) => item.candidateId === candidateId)
  return index < 0 ? null : candidateLabel(index)
}

/**
 * 바꿔 볼 후보. 2개 이상이면 모두 보여 준다. 1개라도 대표 후보가 아니면 보여 준다.
 * 대표 후보가 검증을 통과하지 못하고 다른 후보 하나만 통과한 보고서는, 본문(대표 후보)이 아니라 그 후보가
 * 승인 대상이다. 후보 카드를 숨기면 DBA가 대표 후보 SQL을 보고 다른 후보를 승인하게 된다.
 */
export function reportCandidates(detail: ReportDetail): ReportCandidate[] {
  const list = detail.candidates ?? []
  if (list.length > 1) return list
  return list.length === 1 && list[0].candidateId !== PRIMARY ? list : []
}

/** 처음 보여 줄 후보: 승인 대상 후보가 있으면 그 후보, 없으면 목록 첫 후보 */
export function defaultCandidateId(detail: ReportDetail) {
  const list = reportCandidates(detail)
  const selected = detail.selectedCandidate?.candidateId
  if (selected && list.some((item) => item.candidateId === selected)) return selected
  return list[0]?.candidateId ?? null
}

/**
 * 실제로 보여 줄 후보 ID. 주소(`?candidate=`)의 값이 지금 후보 목록에 있으면 그 값, 없거나 목록에 없는 값이면
 * `defaultCandidateId`다. 후보 칸·본문·승인 요청이 모두 이 값을 쓴다. 목록에 없는 값을 그대로 쓰면 본문은
 * 대표 후보로 돌아가는데, 승인 요청에는 후보 ID가 빠져 서버가 승인 대상 후보(`selectedCandidate`)를 승인한다.
 * 그러면 화면에 보이는 SQL과 실제로 승인되는 후보가 달라진다
 */
export function resolveCandidateId(detail: ReportDetail, requested: string | null | undefined) {
  if (requested && reportCandidates(detail).some((item) => item.candidateId === requested)) {
    return requested
  }
  return defaultCandidateId(detail)
}

/** 승인할 수 있는 검증 방법. 서버 `RewriteCandidates.Entry.verified()`와 같은 규칙이다 */
const APPROVABLE_METHODS = new Set(['result_comparison', 'formal_proof', 'rule_proof'])

/** 이 후보를 승인할 수 있는지: 결과가 같다고 확인했고, 결과 비교나 증명으로 확인했다 */
export function candidateVerified(candidate: ReportCandidate) {
  const { semantics, method } = candidate.verification ?? {}
  return semantics === 'passed' && APPROVABLE_METHODS.has(method ?? '')
}

/** 후보 그래프의 값. 서버 실측 요약과 q-error, 없으면 Rewrite가 잰 실행시간 */
export function candidateChartMetrics(candidate: ReportCandidate): CandidateMetrics | null {
  return candidateMetrics(candidate.measuredSummary, candidate.performance, candidate.maxQError)
}

/** 원본 그래프의 값. 원본 실측 요약이 없으면 null */
export function baselineChartMetrics(detail: ReportDetail): CandidateMetrics | null {
  return candidateMetrics(detail.baselineSummary, null, detail.baselineMaxQError ?? null)
}

/** 서버의 후보 검증(`semantics`)을 보고서 검증 칸(`report.verification`)의 판정으로 */
const OUTCOME: Record<string, BuilderReport['verification']['outcome']> = {
  passed: 'passed',
  failed: 'failed',
  unknown: 'unknown',
}

function toReportVerification(
  candidate: ReportCandidate,
  base: BuilderReport['verification'],
): BuilderReport['verification'] {
  const verification = candidate.verification
  if (!verification) {
    return {
      ...base,
      status: 'not_collected',
      reason: null,
      outcome: null,
      method: null,
      scope: null,
    }
  }
  return {
    ...base,
    status: 'ok',
    reason: verification.reason ?? null,
    outcome: OUTCOME[verification.semantics ?? ''] ?? 'not_run',
    level: verification.level ?? null,
    method: verification.method ?? null,
    // 검증 범위(현재 데이터 / 데이터와 무관)는 Report Builder가 대표 후보로만 적는다. 다른 후보는 방법만 적는다
    scope: null,
    evidence_ref: null,
  }
}

/** Rewrite가 잰 후보 실행시간. 재지 않았으면 null */
function measuredMs(candidate: ReportCandidate) {
  const { status, candidateMs } = candidate.performance ?? {}
  return status === 'measured' && typeof candidateMs === 'number' ? candidateMs : null
}

const NOT_ANALYZED: BuilderReport['impact'] = {
  status: 'not_collected',
  reason: '이 후보는 영향 분석을 하지 않음',
  affected_queries: [],
}

/**
 * 고른 후보로 바꾼 보고서. 대표 후보("1")는 보고서 본문 그대로다.
 * 다른 후보는 후보 값으로 바꾸고, 영향 분석 결과가 따로 없으면 미수집으로 둔다.
 * 승인 대상 해시는 보고서의 것을 그대로 둔다. 서버는 오래된 화면을 보고서 해시로 확인한다(후보별 해시 없음).
 */
export function withCandidate(detail: ReportDetail, candidateId: string | null): ReportDetail {
  const list = reportCandidates(detail)
  const resolved = resolveCandidateId(detail, candidateId)
  const index = list.findIndex((item) => item.candidateId === resolved)
  if (index < 0) return detail
  const candidate = list[index]
  const viewing = { candidateId: candidate.candidateId, label: candidateLabel(index) }
  // 대표 후보는 보고서 본문이 곧 그 후보다. 본문 값을 그대로 쓴다
  if (candidate.candidateId === PRIMARY) return { ...detail, viewing }
  const { report } = detail
  return {
    ...detail,
    viewing,
    caseDetail: candidate.caseDetail,
    report: {
      ...report,
      rewrite: {
        ...report.rewrite,
        candidate: {
          case_id: candidate.caseId ?? '',
          sql: candidate.sql,
          reason: candidate.reason ?? '',
        },
        decision: report.rewrite.decision && {
          ...report.rewrite.decision,
          selected_case_id: candidate.caseId,
        },
        // 검증 시 확인할 사항(`checks`)은 대표 후보를 검증하며 나온 것이라 다른 후보에는 붙이지 않는다.
        // 사례 판정(scope: case)은 사례 ID로 가려지므로 남긴다
        checks: report.rewrite.checks?.filter((check) => check.scope !== 'verification'),
      },
      verification: toReportVerification(candidate, report.verification),
      performance: { ...report.performance, candidate_ms: measuredMs(candidate) },
      approval_target: report.approval_target && {
        ...report.approval_target,
        verified: candidateVerified(candidate),
      },
      impact: candidate.impact ?? NOT_ANALYZED,
      // 운영 실행계획 비교는 Report Builder가 대표 후보로만 한다. 다른 후보에 그 결과를 보여 주지 않는다
      prod_plan_check: {
        status: 'not_collected',
        reason: '대표 후보만 운영 실행계획을 비교함',
        result: null,
      },
    },
  }
}
