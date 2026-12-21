import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

interface TileProps {
  title: string
  unitLabel?: string
  /** 제목 옆 기간 표시. 글이면 회색 칩(예: 최근 1시간), 요소면 그대로 둔다(예: 기간 전환) */
  tag?: ReactNode
  /** 기간 표시 옆 ⓘ 설명 */
  info?: ReactNode
  /** 오른쪽 위 값이나 설명 */
  aside?: ReactNode
  selected?: boolean
  className?: string
  children: ReactNode
}

/** 대시보드 위젯 하나의 틀. 서비스 소개 페이지의 카드처럼 옅은 테두리의 흰 카드이고 제목 줄이 같다 */
export function Tile({
  title,
  unitLabel,
  tag,
  info,
  aside,
  selected,
  className,
  children,
}: TileProps) {
  return (
    <section
      aria-label={title}
      className={cn(
        'flex min-h-0 min-w-0 flex-col rounded-lg border border-result-line bg-white px-4 py-3 shadow-card short:py-1.5',
        selected && 'border-brand shadow-selected',
        className,
      )}
    >
      <header className="flex h-8 shrink-0 items-center gap-2">
        <h2 className="truncate text-base font-semibold text-result-ink">{title}</h2>
        {unitLabel && (
          <span className="text-xs whitespace-nowrap text-result-muted">{unitLabel}</span>
        )}
        {typeof tag === 'string' ? (
          <span className="shrink-0 rounded-xs bg-result-chip px-1.5 py-0.5 text-xs text-result-label lg:max-[84rem]:hidden">
            {tag}
          </span>
        ) : (
          tag
        )}
        {info}
        <div className="ml-auto flex shrink-0 items-baseline gap-1 pl-2 text-[13px] text-result-label">
          {aside}
        </div>
      </header>
      {children}
    </section>
  )
}

/** 차트 대신 보여 주는 안내. `error`면 스크린리더에 알린다 */
export function TileMessage({ children, error }: { children: ReactNode; error?: boolean }) {
  return (
    <p
      role={error ? 'alert' : undefined}
      className={cn(
        'flex flex-1 items-center justify-center text-center text-sm',
        error ? 'text-result-bad-text' : 'text-result-label',
      )}
    >
      {children}
    </p>
  )
}
