import { cn } from '@/lib/utils'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
}

/**
 * 두세 개 중 하나를 고르는 전환 버튼 묶음 (대시보드 응답시간의 `실시간 5분 / 최근 1시간`,
 * 보고서 목록의 `받은 요청 / 내 보고서`).
 *
 * 고른 쪽만 흰 칸으로 떠오르고 나머지는 회색 바탕에 잠긴다. 라디오 버튼이라 화살표 키로도
 * 옮길 수 있고, 스크린리더는 "선택됨"으로 읽는다.
 */
export function SegmentedToggle<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  /** 묶음 전체의 이름 (`aria-label`) */
  label: string
  options: SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn('inline-flex shrink-0 rounded-sm bg-result-chip p-0.5', className)}
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'rounded-xs px-2 py-0.5 text-xs whitespace-nowrap transition-colors',
              active
                ? 'bg-white font-medium text-result-ink shadow-xs'
                : 'text-result-label hover:text-result-ink',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
