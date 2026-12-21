import type { ReportStatus as Status } from '@/api/report'
import { cn } from '@/lib/utils'

import { STATUS_META } from './reportFormat'

/**
 * 보고서 상태. 색 바탕의 배지 대신 글자로 적는다. 반려처럼 요청자가 다시 봐야 하는 상태만 빨강이고,
 * 나머지는 본문 색이다 (목록에서 색이 줄마다 달라 상태보다 색이 먼저 읽히던 것을 줄인다).
 */
export function ReportStatus({ status, className }: { status: Status; className?: string }) {
  const { label, tone } = STATUS_META[status]
  return (
    <span
      className={cn(
        'text-[13px] font-medium whitespace-nowrap',
        tone === 'bad'
          ? 'text-result-bad-text'
          : tone === 'muted'
            ? 'text-result-label'
            : 'text-result-ink',
        className,
      )}
    >
      {label}
    </span>
  )
}
