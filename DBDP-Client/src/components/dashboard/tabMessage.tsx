import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { ROUTES } from '@/constants/routes'

/** 탭 내용 대신 보여 주는 안내 문구 (DB 안 고름, 불러오는 중, 오류, 수집 전) */
export function TabMessage({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center rounded-md border border-line bg-white p-6 text-center text-lg text-ink-secondary">
      {children}
    </div>
  )
}

/**
 * 두 탭이 함께 쓰는 "DB를 안 고른 상태" 안내.
 *
 * 탭 전체를 차지하는 빈 화면이라 글자를 키운다. 할 일(서비스 선택으로 이동)은 줄을 바꿔
 * 한 단계 더 크게 둬서, 안내 문구보다 먼저 눈에 들어오게 한다.
 */
export function NoDatabaseMessage() {
  return (
    <TabMessage>
      <div className="flex flex-col items-center gap-3">
        <p>분석 대상 DB를 먼저 고르세요.</p>
        <Link
          to={ROUTES.DATABASE_SELECT}
          className="text-xl font-semibold text-brand underline-offset-4 hover:underline"
        >
          서비스 선택으로 이동
        </Link>
      </div>
    </TabMessage>
  )
}
