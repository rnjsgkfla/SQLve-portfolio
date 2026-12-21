import type { AnalysisCandidate, AnalysisMetrics } from '@/api/types'
import { formatExecTime } from '@/components/analysis/analysisFormat'
import { cn } from '@/lib/utils'

interface CandidateTableProps {
  candidates: AnalysisCandidate[]
  /** 원본 실측값. 실측을 건너뛰었으면 null이라 단축률을 계산하지 않는다 */
  baseline: AnalysisMetrics | null
  /** 지금 고른 후보 id */
  selectedId: string
  onSelect: (candidateId: string) => void
}

/** 열 너비: 순위 / 후보 / 실행시간 / 실행시간 단축 / 상태 (와이어프레임 v7 `Ranked list`) */
const COLUMNS = 'grid grid-cols-[64px_minmax(0,1fr)_150px_160px_120px] items-center'

/**
 * 원본 대비 실행시간이 줄어든 비율(%)과 몇 배 빨라졌는지.
 * 실측값이 있으면 그 값으로, Rewrite 후보처럼 배수만 있으면 배수로 비율을 구한다. 둘 다 없으면 null.
 */
function execReduction(candidate: AnalysisCandidate, baseline: AnalysisMetrics | null) {
  const speedup =
    candidate.speedup ??
    (baseline && candidate.metrics && candidate.metrics.execMs > 0
      ? baseline.execMs / candidate.metrics.execMs
      : null)
  if (speedup === null || speedup <= 0) return null
  return { percent: Math.round((1 - 1 / speedup) * 100), speedup }
}

/** `19배 빠름`, `1.3배 빠름`. 원본보다 느려졌으면 `1.5배 느림` */
function speedupLabel(speedup: number) {
  const times = speedup >= 1 ? speedup : 1 / speedup
  const text = times >= 10 ? String(Math.round(times)) : times.toFixed(1)
  return `${text}배 ${speedup >= 1 ? '빠름' : '느림'}`
}

/**
 * 개선 후보 순위 목록. 행 전체가 버튼이고, 고르면 아래 그래프와 실행계획 및 SQL 비교가 그 후보 기준으로
 * 바뀐다. 고른 행은 파란 테두리와 연한 파란 바탕으로 둔다.
 */
export function CandidateTable({
  candidates,
  baseline,
  selectedId,
  onSelect,
}: CandidateTableProps) {
  return (
    // 자리가 모자라면 페이지가 아니라 이 목록 안에서만 가로로 스크롤한다
    <div className="overflow-x-auto">
      <div className="flex min-w-[680px] flex-col gap-2 pt-2" role="group" aria-label="개선 후보">
        <div
          className={cn(
            COLUMNS,
            'h-[34px] border-b border-line text-xs font-medium whitespace-nowrap text-result-muted',
          )}
          aria-hidden
        >
          <span className="pl-3.5">순위</span>
          <span className="pl-4">후보</span>
          <span>실행시간</span>
          <span>실행시간 단축</span>
          <span>상태</span>
        </div>

        {candidates.map((candidate, index) => {
          const selected = candidate.id === selectedId
          const reduction = execReduction(candidate, baseline)
          return (
            <button
              key={candidate.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onSelect(candidate.id)}
              className={cn(
                COLUMNS,
                'h-[52px] rounded-sm text-left whitespace-nowrap transition-colors',
                selected
                  ? 'border-[1.5px] border-result-pick bg-result-pick-bg'
                  : 'border border-line bg-white hover:bg-result-tint',
              )}
            >
              <span
                className={cn(
                  'pl-3.5 font-mono text-sm font-medium',
                  selected ? 'text-result-pick' : 'text-result-muted',
                )}
              >
                {index + 1}
              </span>
              <span
                className={cn(
                  'truncate pl-4 text-[15px]',
                  selected ? 'font-bold text-result-ink' : 'font-medium text-result-body',
                )}
              >
                {candidate.id} {candidate.name}
              </span>
              <span className="font-mono text-[15px] text-result-ink">
                {candidate.metrics ? formatExecTime(candidate.metrics.execMs) : '—'}
              </span>
              <span className="flex items-baseline gap-1.5">
                {reduction ? (
                  <>
                    <span className="font-mono text-[15px] font-medium text-result-ink">
                      {reduction.percent >= 0 ? `${reduction.percent}%` : '—'}
                    </span>
                    <span className="text-xs text-result-muted">
                      {speedupLabel(reduction.speedup)}
                    </span>
                  </>
                ) : (
                  <span className="text-sm text-result-muted">실측 없음</span>
                )}
              </span>
              <span>
                <span
                  className={cn(
                    'rounded-xs px-2 py-[3px] text-xs leading-4 font-bold',
                    candidate.verified
                      ? 'bg-result-good-bg text-result-good'
                      : 'bg-result-chip text-result-label',
                  )}
                >
                  {candidate.verified ? '검증됨' : '미검증'}
                </span>
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
