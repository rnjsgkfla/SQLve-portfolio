import { formatClock } from '@/api/liveSeries'
import { cn } from '@/lib/utils'

interface LiveBadgeProps {
  /** 마지막으로 값을 받은 시각 (ms). 아직 없으면 0 */
  updatedAt: number
  failed: boolean
}

/** 실시간 상태 표시. 새 값을 받을 때마다 시각이 바뀌고 옅은 막대가 다시 찬다 */
export function LiveBadge({ updatedAt, failed }: LiveBadgeProps) {
  return (
    <span
      className={cn(
        'relative ml-1 flex items-center gap-1.5 overflow-hidden rounded-sm border bg-white px-2 py-0.5 text-[13px]',
        failed ? 'border-result-bad/40' : 'border-result-line',
      )}
    >
      {!failed && updatedAt > 0 && (
        <span
          key={updatedAt}
          aria-hidden
          className="absolute inset-y-0 left-0 w-full origin-left animate-live-fill bg-state-good-bg motion-reduce:hidden"
        />
      )}
      <span
        className={cn(
          'relative flex items-center gap-1.5 text-xs font-semibold',
          failed ? 'text-result-bad-text' : 'text-state-good-text',
        )}
      >
        {/* 서비스 소개 페이지의 `막혀서 대기 중`과 같은 점. 받는 중이면 천천히 깜박인다 */}
        <span
          aria-hidden
          className={cn(
            'size-1.5 rounded-full',
            failed
              ? 'bg-result-bad'
              : 'animate-blink-slow bg-state-good motion-reduce:animate-none',
          )}
        />
        {failed ? '갱신 실패' : 'LIVE'}
      </span>
      <span className="relative font-mono text-result-ink">
        {updatedAt > 0 ? formatClock(updatedAt) : '--:--:--'}
      </span>
    </span>
  )
}
