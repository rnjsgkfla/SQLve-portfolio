import { useEffect } from 'react'
import { useSearchParams } from 'react-router'

import { findDatabase, isSelectableDatabase } from '@/api/connectionAdapter'
import { DB_PARAM } from '@/constants/routes'
import { useDatabases } from '@/hooks/useDatabases'
import { useDatabaseStore } from '@/stores/databaseStore'

/** 주소에 고른 DB를 붙인다. `/analysis` → `/analysis?db=tpcds` */
export function withDatabase(path: string, databaseId: string | null) {
  return databaseId ? `${path}?${DB_PARAM}=${encodeURIComponent(databaseId)}` : path
}

/**
 * 고른 DB를 주소(`?db=`)와 store 사이에서 맞춘다. 공통 레이아웃에서 한 번 부른다.
 *
 * store는 메모리에만 있어 새로고침하면 비워진다. 주소에 남겨 두면 새로고침하거나 링크를 열어도
 * 같은 DB로 돌아온다 (#19).
 *
 * 주소 값은 **DB 목록과 대조한 뒤에만** 쓴다. 그대로 믿으면 목록에 없는 DB(연결이 끊긴 DB,
 * 시연 빌드에서 감춘 DB, 오타)로도 화면이 열려, 분석은 실제 백엔드의 다른 DB로 나간다.
 *
 * - 주소에 쓸 수 있는 `db`가 있으면 store에 넣는다 (새로고침, 링크로 들어온 경우)
 * - 주소 값이 목록에 없거나 연결이 끊겼으면 주소에서 지운다. 목록을 못 받았을 때는(불러오는 중,
 *   실패) 판단할 수 없으므로 건드리지 않고 기다린다
 * - 주소에 없고 store에만 있으면 주소에 적어 둔다. 뒤로 가기 기록을 늘리지 않도록 현재 기록을
 *   바꿔 치운다(`replace`)
 */
export function useDatabaseParamSync() {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlDatabaseId = searchParams.get(DB_PARAM)
  const { data: databases, isSuccess } = useDatabases()
  const selectedDatabaseId = useDatabaseStore((state) => state.selectedDatabaseId)
  const selectDatabase = useDatabaseStore((state) => state.selectDatabase)

  useEffect(() => {
    if (urlDatabaseId) {
      // 목록을 받기 전에는 주소 값을 지우지도, 믿고 쓰지도 않는다
      if (!isSuccess) return
      // 연결 id여도 그 연결이 속한 서비스를 찾는다 (서비스 단위로 바뀌기 전 주소·선택값)
      const found = findDatabase(databases?.items, urlDatabaseId)
      if (!found || !isSelectableDatabase(found.status)) {
        if (selectedDatabaseId === urlDatabaseId) selectDatabase(null)
        const next = new URLSearchParams(searchParams)
        next.delete(DB_PARAM)
        setSearchParams(next, { replace: true })
        return
      }
      if (found.id !== urlDatabaseId) {
        // 연결 id로 들어왔으면 서비스 id로 바꿔 적는다
        const next = new URLSearchParams(searchParams)
        next.set(DB_PARAM, found.id)
        setSearchParams(next, { replace: true })
      }
      if (found.id !== selectedDatabaseId) selectDatabase(found.id)
      return
    }
    if (!selectedDatabaseId) return
    const next = new URLSearchParams(searchParams)
    next.set(DB_PARAM, selectedDatabaseId)
    setSearchParams(next, { replace: true })
  }, [
    urlDatabaseId,
    selectedDatabaseId,
    selectDatabase,
    searchParams,
    setSearchParams,
    databases,
    isSuccess,
  ])
}

/**
 * DB를 고를 때 쓴다. store와 주소를 함께 바꾼다.
 * 주소만 바꾸면 store를 읽는 화면이 늦게 따라오고, store만 바꾸면 새로고침에서 사라진다.
 */
export function useSelectDatabase() {
  const [searchParams, setSearchParams] = useSearchParams()
  const selectDatabase = useDatabaseStore((state) => state.selectDatabase)

  return function select(databaseId: string) {
    selectDatabase(databaseId)
    const next = new URLSearchParams(searchParams)
    next.set(DB_PARAM, databaseId)
    setSearchParams(next, { replace: true })
  }
}
