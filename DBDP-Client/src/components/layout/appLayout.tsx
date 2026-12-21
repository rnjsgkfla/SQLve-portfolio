import { Outlet } from 'react-router'

import { useDatabaseParamSync } from '@/hooks/useDatabaseParam'

import { AppHeader } from './appHeader'

/**
 * 로그인·DB 선택을 제외한 화면의 공통 레이아웃 (상단 Nav + 본문).
 * 고른 DB를 주소(`?db=`)에 남겨, 새로고침하거나 링크를 열어도 같은 DB로 돌아오게 한다.
 */
export function AppLayout() {
  useDatabaseParamSync()

  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <AppHeader />
      <main className="flex-1 px-6 py-6">
        <Outlet />
      </main>
    </div>
  )
}
