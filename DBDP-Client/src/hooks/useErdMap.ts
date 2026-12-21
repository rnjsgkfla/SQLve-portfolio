import { useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import { asErdMap } from '@/api/dashboardContract'
import { isEmptyResult } from '@/api/request'
import type { ErdMap } from '@/api/types'

/** 실측한 분석이 없어 맵을 만들 수 없을 때 백엔드가 주는 코드 */
const NO_QUERIES = 'ERD_MAP_NOT_FOUND'

/**
 * GET /api/databases/{databaseId}/erd-map: ERD 맵 데이터.
 *
 * 이 연결에서 실측한 서로 다른 SQL(마지막 실측)의 실행계획을 테이블·조인 단위로 모은 값이라
 * 분석이 끝날 때만 바뀐다. 그래서 대시보드의 10초 갱신은 쓰지 않는다.
 *
 * 실측한 분석이 없어 맵을 만들 수 없으면(404 `ERD_MAP_NOT_FOUND`) 오류 대신 null을 돌려준다.
 * 연결을 못 찾은 404(`CONNECTION_NOT_FOUND`)는 뜻이 달라서 오류로 둔다.
 *
 * 본문 타입만 손으로 쓴 것을 쓴다. 이유는 `src/api/dashboardContract.ts`에 적어 뒀다.
 */
export function useErdMap(databaseId: string | null) {
  return useQuery({
    queryKey: ['erdMap', databaseId],
    queryFn: async (): Promise<ErdMap | null> => {
      const { data, error, response } = await api.GET('/api/databases/{databaseId}/erd-map', {
        params: { path: { databaseId: databaseId! } },
      })
      if (data) return asErdMap(data)
      if (isEmptyResult(response, error, NO_QUERIES)) return null
      throw new Error(`ERD 맵을 불러오지 못했습니다 (${response.status})`)
    },
    enabled: databaseId !== null,
  })
}
