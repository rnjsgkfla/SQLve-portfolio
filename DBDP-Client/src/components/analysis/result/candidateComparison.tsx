import type { AnalysisCandidate, AnalysisMetrics } from '@/api/types'
import { cn } from '@/lib/utils'

import { CandidateEffectLegend, CandidateEffectPanel } from './candidateEffectPanel'
import { CandidateTable } from './candidateTable'
import { RESULT_CARD, RESULT_CARD_TITLE } from './resultStyles'

/**
 * 개선 후보 및 성능 비교 (와이어프레임 v7 `02 · 개선 후보 선택 및 성능 비교`).
 * 위에 후보 순위 목록, 아래에 네 지표 막대그래프를 한 카드에 둔다. 목록에서 고른 후보가 그래프에서도 강조된다.
 *
 * 후보나 원본 실측값이 없으면 그 막대를 비우고 `실측 없음`을 표시한다.
 */
export function CandidateComparison({
  candidates,
  baseline,
  selectedId,
  onSelect,
  baselineMeasured = true,
}: {
  candidates: AnalysisCandidate[]
  baseline: AnalysisMetrics
  /** 원본을 실측했는지. 실측을 건너뛰었으면 원본 값이 0으로 채워져 오므로 그래프와 단축률에 쓰지 않는다 */
  baselineMeasured?: boolean
  selectedId: string
  onSelect: (candidateId: string) => void
}) {
  return (
    <section
      aria-label="개선 후보 및 성능 비교"
      className={cn(RESULT_CARD, 'flex flex-col gap-4 px-6 pt-5 pb-6')}
    >
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className={RESULT_CARD_TITLE}>개선 후보 및 성능 비교</h2>
        <CandidateEffectLegend candidates={candidates} selectedId={selectedId} />
      </header>
      <CandidateTable
        candidates={candidates}
        baseline={baselineMeasured ? baseline : null}
        selectedId={selectedId}
        onSelect={onSelect}
      />
      <CandidateEffectPanel
        baseline={baseline}
        baselineMeasured={baselineMeasured}
        candidates={candidates}
        selectedId={selectedId}
      />
    </section>
  )
}
