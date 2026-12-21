import type { ReactNode } from 'react'

import type { AnalysisCheck } from '@/api/types'
import { cn } from '@/lib/utils'

import { RESULT_CARD, RESULT_CARD_TITLE } from './resultStyles'

/**
 * 판정이 정상일 때의 분석 결과 (와이어프레임 v7 `SQL 분석 - 정상`의 `분석 결과`).
 * 항목마다 이름과 `양호` 배지, 값, 한 줄 설명을 두고, 그 아래(`children`)에 개선 후보 없음 안내를 둔다.
 * 판정은 AI가 하므로 값이 기준을 넘는 항목(`ok: false`)이 있을 수 있다. 그 항목은 `양호`를 붙이지 않는다.
 */
export function AnalysisChecks({
  checks,
  children,
}: {
  checks: AnalysisCheck[]
  children?: ReactNode
}) {
  return (
    <section aria-label="분석 결과" className={cn(RESULT_CARD, 'flex flex-col gap-4 px-7 py-6')}>
      <h2 className={RESULT_CARD_TITLE}>분석 결과</h2>

      <ul className="grid gap-3 sm:grid-cols-3">
        {checks.map((check) => (
          <li key={check.label} className="flex flex-col gap-1.5 rounded-md bg-result-tint p-5">
            <p className="flex items-center gap-2 text-[13px] font-medium text-result-sub">
              {check.label}
              {check.ok !== false && (
                <span className="rounded-xs bg-result-good-bg px-1.5 py-0.5 text-xs leading-4 font-bold text-result-good">
                  양호
                </span>
              )}
            </p>
            <p className="font-mono text-[22px] font-medium text-result-ink">{check.value}</p>
            <p className="text-[13px] text-result-label">{check.description}</p>
          </li>
        ))}
      </ul>

      {children}
    </section>
  )
}
