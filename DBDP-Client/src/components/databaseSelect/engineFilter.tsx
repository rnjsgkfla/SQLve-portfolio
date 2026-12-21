import type { DatabaseEngine } from '@/api/types'
import { cn } from '@/lib/utils'

/** 필터 값. 전체는 엔진이 아니므로 따로 둔다. */
export type EngineFilterValue = 'ALL' | DatabaseEngine

/** 엔진별 개수. 필터를 적용하기 전 전체 목록 기준으로 센다. */
export type EngineCounts = Record<EngineFilterValue, number>

const TABS: { value: EngineFilterValue; label: string }[] = [
  { value: 'ALL', label: '전체' },
  { value: 'POSTGRESQL', label: 'PostgreSQL' },
  { value: 'MYSQL', label: 'MySQL' },
  { value: 'MARIADB', label: 'MariaDB' },
]

interface EngineFilterProps {
  value: EngineFilterValue
  counts: EngineCounts
  onChange: (value: EngineFilterValue) => void
}

/** 엔진 필터 탭: 전체 / PostgreSQL / MySQL / MariaDB, 엔진별 개수 */
export function EngineFilter({ value, counts, onChange }: EngineFilterProps) {
  return (
    // 회색 트랙 위에 고른 탭만 흰 칩으로 띄운다. 바탕(#f4f5f7)과 구분되도록 트랙은 한 단계 진하게
    <div
      className="flex gap-0.5 rounded-md bg-[#e5e8eb] p-[3px]"
      role="group"
      aria-label="엔진 필터"
    >
      {TABS.map((tab) => {
        const count = counts[tab.value]
        // MVP 1은 PostgreSQL만 지원한다. 개수가 0인 엔진은 고를 수 없게 흐리게 둔다.
        const disabled = tab.value !== 'ALL' && count === 0
        const selected = value === tab.value

        return (
          <button
            key={tab.value}
            type="button"
            disabled={disabled}
            aria-pressed={selected}
            onClick={() => onChange(tab.value)}
            className={cn(
              'rounded-sm px-3 py-1.5 text-[13px] tracking-[-0.01em] transition-colors outline-none focus-visible:ring-3 focus-visible:ring-brand/40',
              selected
                ? 'bg-white font-semibold text-[#191f28] shadow-xs'
                : 'font-medium text-[#6b7684] hover:text-[#191f28]',
              disabled && 'pointer-events-none opacity-45',
            )}
          >
            {tab.label} {count}
          </button>
        )
      })}
    </div>
  )
}
