import type { ReportCandidate, ReportDetail } from '@/api/report'
import {
  CandidateEffectLegend,
  CandidateEffectPanel,
  type ChartCandidate,
} from '@/components/analysis/result/candidateEffectPanel'
import { cn } from '@/lib/utils'

import {
  baselineChartMetrics,
  candidateChartMetrics,
  candidateLabel,
  reportCandidates,
} from './reportCandidateView'
import { type Tone } from './reportFormat'
import { ReportSection, ToneIcon } from './reportParts'

/** 후보 칸의 검증 한 마디. 통과는 색 없이, 그 밖에는 승인할 수 없어 색을 쓴다 */
function verificationVerdict(candidate: ReportCandidate): { text: string; tone: Tone } {
  switch (candidate.verification?.semantics) {
    case 'passed':
      return { text: '결과 동일', tone: 'plain' }
    case 'failed':
      return { text: '결과 다름', tone: 'bad' }
    default:
      return { text: '결과 판단 불가', tone: 'warn' }
  }
}

/** 그래프 막대 이름. SQL 분석 화면처럼 `A`, `B`, `C`만 쓴다 */
function chartId(index: number) {
  return String.fromCharCode(65 + index)
}

/**
 * 개선 후보 고르기와 성능 비교. 요약 카드 위에 한 카드로 둔다.
 *
 * - 위: 후보마다 한 칸(이름, 튜닝 방식, 결과 동일 여부). 누른 칸의 후보로 아래 보고서 전체를 바꾼다
 * - 아래: SQL 분석 화면과 같은 네 지표 막대그래프(`CandidateEffectPanel`). 고른 후보만 파랑이다
 *
 * 후보 지표가 하나도 없으면(원본·후보 모두 실측 없음) 그래프는 그리지 않는다.
 */
export function CandidateTabs({
  detail,
  selectedId,
  onSelect,
}: {
  detail: ReportDetail
  selectedId: string | null
  onSelect: (candidateId: string) => void
}) {
  const list = reportCandidates(detail)
  if (list.length === 0) return null
  const approvedId =
    detail.meta.status === 'APPROVED' ? (detail.selectedCandidate?.candidateId ?? null) : null
  const chartCandidates: ChartCandidate[] = list.map((candidate, index) => ({
    id: chartId(index),
    metrics: candidateChartMetrics(candidate),
  }))
  const selectedIndex = Math.max(
    list.findIndex((candidate) => candidate.candidateId === selectedId),
    0,
  )
  const baseline = baselineChartMetrics(detail)
  const hasChart = baseline !== null || chartCandidates.some((candidate) => candidate.metrics)
  return (
    <ReportSection
      title="개선 후보 및 성능 비교"
      after={<span className="text-[13px] font-medium text-result-label">{list.length}개</span>}
      aside={
        hasChart && (
          <CandidateEffectLegend candidates={chartCandidates} selectedId={chartId(selectedIndex)} />
        )
      }
    >
      <div
        role="tablist"
        aria-label="개선 후보"
        className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(240px,1fr))]"
      >
        {list.map((candidate, index) => {
          const selected = candidate.candidateId === selectedId
          const verdict = verificationVerdict(candidate)
          return (
            <button
              key={candidate.candidateId}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSelect(candidate.candidateId)}
              className={cn(
                'flex min-w-0 flex-col gap-1 rounded-sm px-3.5 py-2.5 text-left transition-colors outline-none',
                'focus-visible:ring-2 focus-visible:ring-result-pick-text',
                selected
                  ? 'border-[1.5px] border-result-pick bg-result-pick-bg'
                  : 'border border-line bg-white hover:bg-result-tint',
              )}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span
                  className={cn(
                    'text-[13px]',
                    selected ? 'font-bold text-result-pick' : 'font-semibold text-result-ink',
                  )}
                >
                  {candidateLabel(index)}
                </span>
                {approvedId === candidate.candidateId && (
                  <span className="text-xs font-medium text-state-good-text">승인함</span>
                )}
              </span>
              <span className="flex items-center justify-between gap-3 text-xs">
                <span className="truncate font-mono text-result-label">
                  {candidate.caseDetail?.strategy ?? candidate.caseId ?? '-'}
                </span>
                <span
                  className={cn(
                    'flex shrink-0 items-center gap-1',
                    verdict.tone === 'plain' ? 'text-result-label' : 'font-medium',
                    verdict.tone === 'bad' && 'text-result-bad-text',
                    verdict.tone === 'warn' && 'text-result-warn-text',
                  )}
                >
                  {verdict.tone !== 'plain' && <ToneIcon tone={verdict.tone} />}
                  {verdict.text}
                </span>
              </span>
            </button>
          )
        })}
      </div>
      {hasChart && (
        <div className="mt-4">
          <CandidateEffectPanel
            baseline={
              baseline ?? {
                execMs: 0,
                diskReadBlocks: null,
                diskReadBytes: null,
                bufferHitBlocks: null,
                maxQError: null,
              }
            }
            baselineMeasured={baseline !== null}
            candidates={chartCandidates}
            selectedId={chartId(selectedIndex)}
          />
        </div>
      )}
    </ReportSection>
  )
}
