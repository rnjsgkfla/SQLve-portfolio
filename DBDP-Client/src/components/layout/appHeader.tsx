import { Link } from 'react-router'

import sqlveWordmark from '@/assets/sqlveWordmark.png'
import { ROUTES } from '@/constants/routes'
import { isMockMode } from '@/lib/env'
import { useDatabaseStore } from '@/stores/databaseStore'

import { DatabaseSwitcher } from './databaseSwitcher'
import { MainNav } from './mainNav'
import { NotificationButton } from './notificationButton'
import { UserMenu } from './userMenu'

interface AppHeaderProps {
  /**
   * 화면 이름. 넘기면 DB 선택과 메뉴 대신 이 글자를 보여 준다.
   * DB를 고르기 전 화면(서비스 선택)에서 쓴다. 예) <AppHeader title="서비스 선택" />
   */
  title?: string
}

/**
 * 공통 헤더: 로고, 분석 대상 DB 선택, 상단 메뉴, 알림, 사용자.
 *
 * 높이는 56px(`--spacing-header`)이다. 본문(특히 대시보드)이 쓸 높이를 늘리려고 와이어프레임
 * (64px)보다 낮췄다. 본문을 스크롤해도 헤더는 위에 붙어 있는다(`sticky`).
 *
 * 토스 화면처럼 가볍게 둔다: 구분선과 테두리를 줄이고, 글자는 14~15px, 회색 단계(gray/900, 500)로
 * 위계를 나눈다. 상자 대신 연한 회색 바탕(gray/100)과 마우스를 올렸을 때의 바탕으로 누르는 자리를 보인다.
 *
 * 좁은 화면에서 넘치지 않도록 2xl(1536px) 미만에서는 좌우 여백, 간격, DB 선택 폭, 메뉴 글자를
 * 한 단계 줄이고, xl(1280px) 미만에서는 사용자 이름을 숨기고 아바타만 둔다.
 *
 * 분석 대상 DB를 고르기 전에는 상단 메뉴를 숨긴다. 어느 화면이든 DB가 있어야 볼 게 있어서,
 * 메뉴로 먼저 들어가면 빈 화면만 보게 된다.
 */
export function AppHeader({ title }: AppHeaderProps) {
  // DB를 고르기 전에는 갈 수 있는 화면이 없다. 메뉴를 숨겨 DB부터 고르게 한다
  const selectedDatabaseId = useDatabaseStore((state) => state.selectedDatabaseId)

  const logo = (
    <img
      src={sqlveWordmark}
      alt="SQLve"
      width={82}
      height={22}
      className="h-[22px] w-[82px] shrink-0 object-contain"
    />
  )

  return (
    <header className="sticky top-0 z-30 flex h-header shrink-0 items-center justify-between border-b border-result-line bg-background px-5 2xl:px-7 print:hidden">
      <div className="flex min-w-0 items-center gap-5 2xl:gap-6">
        {/* DB를 고르기 전 화면에서는 대시보드로 보내지 않도록 로고를 링크로 만들지 않는다 */}
        {title ? (
          logo
        ) : (
          <Link to={ROUTES.DASHBOARD} aria-label="SQLve 홈">
            {logo}
          </Link>
        )}
        {title ? (
          <span className="text-[15px] font-semibold text-result-ink">{title}</span>
        ) : (
          <div className="flex min-w-0 items-center gap-3 2xl:gap-4">
            <DatabaseSwitcher />
            {selectedDatabaseId && <MainNav />}
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2 2xl:gap-3">
        {/*
          목 데이터가 섞여 있으면 어느 화면에서나 알 수 있게 한다. 시연에서 보는 사람이
          실제 측정값으로 오해하지 않도록 (#42)
        */}
        {isMockMode && (
          <span
            title="백엔드에 아직 없는 API는 목 데이터로 보여 줍니다"
            className="mr-1 shrink-0 rounded-xs bg-result-chip px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-result-label"
          >
            목 데이터
          </span>
        )}
        <NotificationButton />
        <UserMenu />
      </div>
    </header>
  )
}
