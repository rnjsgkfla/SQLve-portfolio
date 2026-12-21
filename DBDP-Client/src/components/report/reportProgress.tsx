import { Check, Pause, X } from 'lucide-react'

import type { ReportDetail } from '@/api/report'
import { cn } from '@/lib/utils'

import { reportSteps, type Step, type StepTone } from './reportSteps'

const MARK: Record<StepTone, string> = {
  plain: 'border-result-body bg-result-body',
  good: 'border-state-good bg-state-good',
  bad: 'border-state-bad bg-state-bad',
  hold: 'border-ink-secondary bg-ink-secondary',
  none: 'border-ink-secondary bg-ink-secondary',
}
const LABEL: Record<StepTone, string> = {
  plain: 'text-result-ink',
  good: 'text-state-good-text',
  bad: 'text-result-bad-text',
  hold: 'text-result-label',
  none: 'text-result-label',
}

function StepMark({ step }: { step: Step }) {
  if (step.state === 'todo') {
    return <span className="size-5 shrink-0 rounded-full border border-result-faint bg-white" />
  }
  if (step.state === 'current') {
    // 지금 머무는 칸: 아직 끝나지 않아 체크 대신 가운데 점
    return (
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full border-2 border-result-body bg-white">
        <span className="size-2 rounded-full bg-result-body" />
      </span>
    )
  }
  const Icon =
    step.tone === 'bad' || step.tone === 'none' ? X : step.tone === 'hold' ? Pause : Check
  return (
    <span
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded-full border',
        MARK[step.tone],
      )}
    >
      <Icon className="size-3 text-white" strokeWidth={3} aria-hidden />
    </span>
  )
}

/**
 * 보고서 상태 바 (소개 페이지 `튜닝 보고서` 장면의 승인 상태와 같은 모양, #231).
 * 제목 줄 오른쪽 끝, 요약 카드 바로 위(카드 밖)에 둔다. 지나온 칸은 체크, 지금 칸은 점, 남은 칸은 빈 원이다.
 */
export function ReportProgress({
  detail,
  className,
}: {
  detail: ReportDetail
  className?: string
}) {
  const steps = reportSteps(detail)
  return (
    <ol aria-label="보고서 상태" className={cn('flex items-center', className)}>
      {steps.map((step, index) => {
        const last = index === steps.length - 1
        const reached = step.state !== 'todo'
        const lineDone = !last && steps[index + 1].state !== 'todo'
        return (
          <li
            key={step.label}
            aria-current={
              step.state === 'current' || (last && step.state === 'done') ? 'step' : undefined
            }
            className={cn('flex items-center', !last && 'flex-1')}
          >
            <span className="flex items-center gap-2">
              <StepMark step={step} />
              <span
                className={cn(
                  'text-[13px] font-medium whitespace-nowrap',
                  reached ? LABEL[step.tone] : 'text-result-muted',
                )}
              >
                {step.label}
              </span>
            </span>
            {!last && (
              <span
                aria-hidden
                className={cn(
                  'mx-3 h-px min-w-6 flex-1',
                  lineDone ? 'bg-result-body' : 'bg-result-line',
                )}
              />
            )}
          </li>
        )
      })}
    </ol>
  )
}
