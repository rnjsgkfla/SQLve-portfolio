import type { ComponentProps, ReactNode } from 'react'

/**
 * 카드 안의 빈 안내 상자 (와이어프레임 v7 `SQL 분석 - 정상`의 `개선 후보를 만들지 않았어요`).
 * 굵은 제목 한 줄과 흐린 설명을 가운데 정렬로 둔다. 후보가 없는 두 화면이 같은 모양을 쓴다.
 */
export function EmptyNotice({
  title,
  children,
  ...props
}: { title: ReactNode; children: ReactNode } & Omit<ComponentProps<'div'>, 'title' | 'className'>) {
  return (
    <div
      {...props}
      className="flex flex-col items-center justify-center gap-1.5 rounded-md bg-result-tint px-6 py-9 text-center"
    >
      <p className="text-base font-bold text-result-ink">{title}</p>
      <p className="text-[13px] leading-5 text-result-label">{children}</p>
    </div>
  )
}
