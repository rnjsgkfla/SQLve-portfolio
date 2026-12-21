import { useEffect, useRef, type ReactNode } from 'react'

import { EXEC_TIME_CHECK_LABEL, rewriteAttempted } from '@/api/analysisAdapter'
import type { AnalysisResult } from '@/api/types'
import { formatKstTime } from '@/components/analysis/analysisFormat'
import { useAnalysisStore } from '@/stores/analysisStore'

import { AnalysisActions } from './analysisActions'
import { AnalysisChecks } from './analysisChecks'
import { BottleneckCause } from './bottleneckCause'
import { CandidateComparison } from './candidateComparison'
import { NoCandidates } from './noCandidates'
import { NoRewriteCandidates } from './noRewriteCandidates'
import { PlanComparison } from './planComparison'
import { QuerySummaryBar } from './querySummaryBar'

/** 노드를 눌러 실행계획으로 스크롤할 때 위에 남길 여백 (px) */
const PLAN_SCROLL_MARGIN = 12

/** 후보가 없을 때 제목 옆 설명: `재작성 후보 없음, 14:41 분석` */
function noCandidateMeta(result: AnalysisResult) {
  const time = formatKstTime(result.createdAt)
  const label = rewriteAttempted(result.decision) ? '재작성 후보 없음' : '재작성 대상 아님'
  return [label, time && `${time} 분석`].filter(Boolean).join(', ')
}

/**
 * 결과 화면 바탕. 와이어프레임 v7은 회색 바탕 위에 흰 카드를 띄운다. 본문(`main`)의 여백(p-6)을 음수
 * 여백으로 덮어 화면 끝까지 회색으로 채우고, 안쪽 여백은 다시 준다. 이 화면만 바꾸고 다른 화면은 그대로다.
 */
function ResultCanvas({ children }: { children: ReactNode }) {
  return (
    <div className="-m-6 flex min-h-[calc(100svh-var(--spacing-header))] flex-col gap-6 bg-result-canvas p-6">
      {children}
    </div>
  )
}

/**
 * 분석 결과 화면 (와이어프레임 v7, #161).
 *
 * 판정이 `개선 필요`면 쿼리 요약, 병목 진단, 개선 후보 및 성능 비교, 실행계획 및 SQL 비교
 * 순으로 둔다. `정상`이면 쿼리 요약과 분석 결과(항목별 양호, 개선 후보 없음 안내)만 둔다(와이어프레임 v7
 * `SQL 분석 - 정상`).
 */
export function AnalysisResultView({
  result,
  onEditSql,
}: {
  result: AnalysisResult
  onEditSql: () => void
}) {
  const pickedCandidateId = useAnalysisStore((state) => state.pickedCandidateId)
  const pickedNodeId = useAnalysisStore((state) => state.pickedNodeId)
  const pickCandidate = useAnalysisStore((state) => state.pickCandidate)
  const pickNode = useAnalysisStore((state) => state.pickNode)

  // 고르기 전에는 1순위 후보를 보여 준다
  const candidate =
    result.candidates.find((item) => item.id === pickedCandidateId) ?? result.candidates[0] ?? null

  // 노드를 누르면 실행계획부터 선택한 노드와 SQL 비교까지 보이도록 카드 위쪽으로 스크롤한다.
  // 처음 열었을 때(고른 노드 없음)는 화면 맨 위에서 시작해야 하니 움직이지 않는다
  const planRef = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!pickedNodeId) return
    const top = planRef.current?.getBoundingClientRect().top
    if (top === undefined) return
    window.scrollBy({ top: top - PLAN_SCROLL_MARGIN, behavior: 'smooth' })
  }, [pickedNodeId])

  if (result.verdict === 'OK') {
    return (
      <ResultCanvas>
        <QuerySummaryBar result={result} />
        <AnalysisChecks checks={result.checks}>
          <NoCandidates
            slowThresholdSec={result.slowThresholdSec}
            // 실행시간 항목이 기준 안이면 ok. 실측하지 못했으면 ok가 false다
            withinThreshold={
              result.checks.find((check) => check.label === EXEC_TIME_CHECK_LABEL)?.ok !== false
            }
          />
        </AnalysisChecks>
        <AnalysisActions result={result} onEditSql={onEditSql} />
      </ResultCanvas>
    )
  }

  /*
   * 판정이 `개선 필요`인데 재작성 후보가 없을 수 있다. 재작성은 DBA의 과거 승인 사례가 있을 때만 하므로
   * (결정 로그 `AI 에이전트 흐름`) 후보가 0개인 결과가 자주 온다. 후보 자리에 왜 없는지만 짧게 두고,
   * 진단 결과(병목 진단, 실행계획, SQL, 노드 상세)는 그대로 보여 준다.
   */
  return (
    <ResultCanvas>
      <QuerySummaryBar result={result} />
      {result.cause && <BottleneckCause cause={result.cause} />}

      {candidate ? (
        <CandidateComparison
          candidates={result.candidates}
          baseline={result.baseline}
          baselineMeasured={!result.unmeasuredReason}
          selectedId={candidate.id}
          onSelect={pickCandidate}
        />
      ) : (
        <NoRewriteCandidates
          meta={noCandidateMeta(result)}
          decision={result.decision}
          rewrite={result.rewrite}
        />
      )}

      <PlanComparison
        ref={planRef}
        result={result}
        candidate={candidate}
        pickedNodeId={pickedNodeId}
        onSelectNode={pickNode}
      />

      <AnalysisActions result={result} onEditSql={onEditSql} />
    </ResultCanvas>
  )
}
