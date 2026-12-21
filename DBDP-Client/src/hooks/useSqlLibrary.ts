import { queryOptions, useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import { toSqlLibraryDetail, toSqlLibraryFolders } from '@/api/sqlLibrary'

/**
 * GET /api/services/{serviceId}/queries/tree: 서비스 쿼리 폴더 트리. 창을 열었을 때만 부른다.
 * 서비스 id는 헤더에서 고른 DB(`selectedDatabaseId`)다.
 */
export function useSqlLibrary(serviceId: string | null) {
  return useQuery({
    queryKey: ['sqlLibrary', 'tree', serviceId],
    queryFn: async () => {
      const { data, response } = await api.GET('/api/services/{serviceId}/queries/tree', {
        params: { path: { serviceId: serviceId! } },
      })
      if (!data) throw new Error(`쿼리 목록을 불러오지 못했습니다 (${response.status})`)
      return toSqlLibraryFolders(data)
    },
    enabled: serviceId !== null,
    staleTime: 60_000,
  })
}

/**
 * GET /api/services/{serviceId}/queries/{id}: 고른 쿼리 하나와 `$n` 자리의 추천 값.
 * 미리보기(`useQuery`)와 불러오기(`fetchQuery`)가 같은 옵션을 써서 한 번만 묻는다.
 */
export function sqlLibraryDetailOptions(serviceId: string, queryId: string) {
  return queryOptions({
    queryKey: ['sqlLibrary', 'detail', serviceId, queryId],
    queryFn: async () => {
      const { data, response } = await api.GET('/api/services/{serviceId}/queries/{queryId}', {
        params: { path: { serviceId, queryId } },
      })
      if (!data) throw new Error(`쿼리를 불러오지 못했습니다 (${response.status})`)
      return toSqlLibraryDetail(data)
    },
    staleTime: 60_000,
  })
}
