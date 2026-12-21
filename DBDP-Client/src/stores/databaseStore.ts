import { create } from 'zustand'

import { DB_PARAM } from '@/constants/routes'

/** 상단 DB Select에서 선택한 분석 대상 DB (MVP 1은 PostgreSQL 1개) */
interface DatabaseState {
  selectedDatabaseId: string | null
  selectDatabase: (id: string | null) => void
}

/**
 * 첫 값은 주소(`?db=`)에서 잡는다. 새로고침했을 때 "DB를 먼저 고르세요" 안내와 메뉴 없는 헤더가
 * 한 프레임 보였다 사라지는 깜빡임을 없애기 위해서다.
 *
 * 이 값이 쓸 수 있는 DB인지는 `useDatabaseParamSync`가 DB 목록을 받은 뒤 확인하고,
 * 아니면 그때 비운다.
 */
function databaseIdInUrl() {
  if (typeof window === 'undefined') return null
  return new URLSearchParams(window.location.search).get(DB_PARAM)
}

export const useDatabaseStore = create<DatabaseState>()((set) => ({
  selectedDatabaseId: databaseIdInUrl(),
  selectDatabase: (id) => set({ selectedDatabaseId: id }),
}))
