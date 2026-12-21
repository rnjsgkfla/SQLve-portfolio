import { rewriteAttempted } from '@/api/analysisAdapter'
import type { AnalysisDecision, RewriteOutcome } from '@/api/types'
import { cn } from '@/lib/utils'

import { EmptyNotice } from './emptyNotice'
import { RESULT_CARD, RESULT_CARD_TITLE } from './resultStyles'

interface NoRewriteCandidatesProps {
  /** 표 제목 옆 설명 (예: 재작성 후보 없음, 14:41 분석) */
  meta: string
  /** `개선 필요`의 세부 판정. 없으면 `FIX`로 본다 */
  decision?: AnalysisDecision | null
  /** Rewrite 결과 상태. `FIX`일 때 후보가 왜 없는지 나눈다. 없으면 Rewrite 결과를 받지 못한 것 */
  rewrite?: RewriteOutcome | null
}

const NEXT_FIX = '보고서로 내보내 DBA에게 튜닝을 요청하세요.'

/**
 * 세부 판정별 안내 문구 (#97).
 *
 * 백엔드는 `FIX`일 때만 Rewrite(과거 승인 사례로 재작성 후보 찾기)를 부른다. 그래서 "유사한 사례가 없다"는
 * `FIX`인데 후보가 없을 때만 맞는 말이다. 다른 판정은 사례를 찾아보지도 않았으므로 해야 할 일을 알린다.
 */
const MESSAGES: Record<AnalysisDecision, { title: string; next: string }> = {
  FIX: {
    title: '유사한 기존 튜닝 사례가 없습니다',
    next: NEXT_FIX,
  },
  OPS_ACTION: {
    title: 'SQL 수정 대상이 아닙니다',
    next: '운영 조치를 확인하세요. 보고서로 내보내면 AI가 제안한 권장 조치(인덱스, 통계, 설정)를 볼 수 있습니다.',
  },
  NEEDS_REVIEW: {
    title: '근거가 부족해 사람 검토가 필요합니다',
    next: '보고서로 내보내 DBA에게 검토를 요청하세요.',
  },
}

/**
 * `FIX`인데 후보가 없을 때 Rewrite 결과로 이유를 나눈다(#121).
 *
 * "유사한 기존 튜닝 사례가 없다"는 Rewrite가 승인 사례를 찾지 못했을 때(`NO_RELEVANT_CASE`)만 맞는 말이다.
 * 사례는 찾았지만 적용 조건이 안 맞았거나, 근거가 부족했거나, 호출이 실패했으면 그대로 알린다.
 */
function fixMessage(rewrite: RewriteOutcome | null | undefined): { title: string; next: string } {
  if (!rewrite) {
    return { title: '개선 후보 정보가 없습니다', next: NEXT_FIX }
  }
  if (rewrite.status === 'running') {
    return { title: '개선 후보를 만드는 중입니다', next: '잠시 후 다시 확인하세요.' }
  }
  if (rewrite.status === 'blocked' || rewrite.status === 'failed') {
    return { title: '개선 후보를 만들지 못했습니다', next: NEXT_FIX }
  }
  if (rewrite.resultDiffers) {
    return { title: '후보를 만들었지만 결과가 원본과 달라 쓰지 않았습니다', next: NEXT_FIX }
  }
  switch (rewrite.reasonCode) {
    case 'NO_RELEVANT_CASE':
      return MESSAGES.FIX
    case 'CASE_NOT_APPLICABLE':
      return {
        title: '유사한 사례는 있지만 이 쿼리에 적용할 조건이 맞지 않습니다',
        next: NEXT_FIX,
      }
    case 'CANDIDATE_REJECTED':
      return { title: '후보가 검증 기준을 통과하지 못했습니다', next: NEXT_FIX }
    case 'INSUFFICIENT_EVIDENCE':
      return { title: '근거가 부족해 개선 후보를 만들지 않았습니다', next: NEXT_FIX }
    default:
      return { title: '개선 후보를 만들지 않았습니다', next: NEXT_FIX }
  }
}

/**
 * 판정은 `개선 필요`인데 재작성 후보가 없을 때의 개선 후보 영역.
 *
 * 재작성은 DBA의 과거 승인 사례가 있을 때만 한다(결정 로그 `AI 에이전트 흐름`). 후보가 없으면 근거 없는
 * SQL을 만들지 않고, 왜 없는지와 다음에 할 일만 짧게 알린다(문구는 세부 판정에 따라 다르다).
 * 진단 결과(병목 원인, 실행계획, SQL 코드, 노드 상세)는 아래에 그대로 둔다.
 */
export function NoRewriteCandidates({ meta, decision, rewrite }: NoRewriteCandidatesProps) {
  const message = rewriteAttempted(decision) ? fixMessage(rewrite) : MESSAGES[decision!]
  return (
    <section
      aria-label="개선 후보"
      className={cn(RESULT_CARD, 'flex flex-col gap-4 px-6 pt-5 pb-6')}
    >
      <header className="flex flex-wrap items-baseline justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h2 className={RESULT_CARD_TITLE}>개선 후보</h2>
          <span className="text-sm text-result-muted">{meta}</span>
        </div>
        <span className="text-xs text-result-muted">
          진단 결과와 실행계획은 그대로 확인할 수 있습니다
        </span>
      </header>

      <EmptyNotice title={message.title}>{message.next}</EmptyNotice>
    </section>
  )
}
