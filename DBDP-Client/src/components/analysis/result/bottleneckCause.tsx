import type { AnalysisCause } from '@/api/types'
import { cn } from '@/lib/utils'

import { Paragraphs } from './paragraphs'
import { RESULT_CARD, RESULT_CARD_TITLE } from './resultStyles'

/**
 * 병목 진단 (와이어프레임 v7 `01 · 병목 원인`).
 *
 * 연한 회색 상자 안에 원인 설명을 먼저 두고, 그 아래에 병목 패턴(이 쿼리가 느린 이유를 분류한 키워드)을
 * 작은 태그로 붙인다. 패턴은 실행계획 노드의 `patterns`와 같은 값이다.
 */
export function BottleneckCause({
  cause,
  className,
}: {
  cause: AnalysisCause
  className?: string
}) {
  return (
    <section
      aria-label="병목 진단"
      className={cn(RESULT_CARD, 'flex flex-col gap-4 px-7 py-6', className)}
    >
      <h2 className={RESULT_CARD_TITLE}>병목 진단</h2>

      <div className="flex flex-col gap-4 rounded-md bg-result-subtle px-4 py-5">
        <Paragraphs
          text={cause.text}
          // 문단 사이를 4px로 붙인다(Paragraphs 기본은 14px)
          className="text-sm leading-5 tracking-[-0.01em] text-result-body [&>p]:mt-1"
        />
        {cause.tags.length > 0 && (
          <ul aria-label="병목 패턴" className="flex flex-wrap gap-1.5">
            {cause.tags.map((tag) => (
              <li
                key={tag}
                className="rounded-xs border border-result-line bg-white px-2 py-1 text-[11px] text-ink-secondary"
              >
                {tag}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
