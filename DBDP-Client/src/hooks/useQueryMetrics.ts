import { useQueries, useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import { asResponsePoints, asTopQueries } from '@/api/dashboardContract'
import { fetchQueryStatement } from '@/api/queryStatement'
import { isEmptyResult } from '@/api/request'
import type { QueryStatement, ResponsePoints, TopQueries } from '@/api/types'

/** 두 API가 함께 보는 구간. 와이어프레임의 `최근 1시간` */
export const QUERY_METRICS_RANGE = '1h'

/**
 * 갱신 주기 (ms).
 *
 * 둘 다 **1분 표본**을 집계한 값이라 10초마다 물어도 같은 답이 온다. 그래서 대시보드 지표
 * (`DASHBOARD_REFRESH_MS`, 10초)보다 느리게 묻는다. 1분을 꽉 채워 기다리면 새 점이 최대
 * 1분 늦게 보이므로 그 절반으로 잡았다.
 */
export const QUERY_METRICS_MS = 30_000

/** 지표를 수집하지 않는 DB일 때의 코드. 대시보드 지표(`useDashboard`)와 같다 */
const NOT_COLLECTED = 'DASHBOARD_METRICS_NOT_FOUND'

/**
 * GET /api/databases/{databaseId}/metrics/response-points: 최근 1시간 응답시간 산점도.
 *
 * 점 하나가 한 쿼리의 1분 평균이라, 평균 선 하나로는 안 보이던 "느린 쿼리 몇 개가 평균을
 * 끌어올린" 모양이 그대로 보인다. 1분마다 지표별 상위 10개만 저장하므로 모든 쿼리가 점이
 * 되지는 않는다.
 *
 * 404 `DASHBOARD_METRICS_NOT_FOUND`(pg_stat_statements 없음)는 오류가 아니라 수집 전이라
 * null을 돌려준다. 연결을 못 찾은 404는 뜻이 달라 오류로 둔다.
 */
export function useResponsePoints(databaseId: string | null) {
  return useQuery({
    queryKey: ['responsePoints', databaseId],
    queryFn: async (): Promise<ResponsePoints | null> => {
      const { data, error, response } = await api.GET(
        '/api/databases/{databaseId}/metrics/response-points',
        { params: { path: { databaseId: databaseId! }, query: { range: QUERY_METRICS_RANGE } } },
      )
      if (data) return asResponsePoints(data)
      if (isEmptyResult(response, error, NOT_COLLECTED)) return null
      throw new Error(`응답시간 지표를 불러오지 못했습니다 (${response.status})`)
    },
    enabled: databaseId !== null,
    refetchInterval: (query) => (query.state.data === null ? false : QUERY_METRICS_MS),
  })
}

/** Top 3 표에 보여 줄 줄 수. 와이어프레임의 `평균 실행 시간 Top 3` */
const TOP_QUERY_LIMIT = 3

/**
 * GET /api/databases/{databaseId}/queries/top: 최근 1시간 평균 실행 시간 상위 쿼리.
 *
 * **지금 실행 중인 쿼리가 아니라 구간 집계다.** 지금 오래 걸리고 있는 쿼리는 `/dashboard`의
 * `slowQueries`가 따로 준다. 산점도와 같은 1분 표본을 쓰므로 두 위젯의 값이 서로 맞는다.
 */
export function useTopQueries(databaseId: string | null) {
  return useQuery({
    queryKey: ['topQueries', databaseId],
    queryFn: async (): Promise<TopQueries | null> => {
      const { data, error, response } = await api.GET('/api/databases/{databaseId}/queries/top', {
        params: {
          path: { databaseId: databaseId! },
          query: { range: QUERY_METRICS_RANGE, limit: TOP_QUERY_LIMIT },
        },
      })
      if (data) return asTopQueries(data)
      if (isEmptyResult(response, error, NOT_COLLECTED)) return null
      throw new Error(`상위 쿼리를 불러오지 못했습니다 (${response.status})`)
    },
    enabled: databaseId !== null,
    refetchInterval: (query) => (query.state.data === null ? false : QUERY_METRICS_MS),
  })
}

/**
 * 이름은 서비스 쿼리 목록(#196)에서 오고 수집 중에는 바뀌지 않는다. Top 3가 30초마다 갱신돼도
 * 같은 쿼리는 다시 묻지 않도록 길게 둔다
 */
const STATEMENT_STALE_MS = 10 * 60_000

/**
 * 쿼리 하나의 문장 조회 옵션. Top 3 이름 표시(`useQueryNames`)와 "분석" 버튼(`fetchQuery`)이
 * 같은 키와 캐시를 나눠 쓴다
 */
export function queryStatementOptions(databaseId: string, queryId: string) {
  return {
    queryKey: ['queryStatement', databaseId, queryId] as const,
    queryFn: (): Promise<QueryStatement> => fetchQueryStatement(databaseId, queryId),
    staleTime: STATEMENT_STALE_MS,
    retry: false,
  }
}

/**
 * GET /api/databases/{databaseId}/queries/{queryId}/statement 를 쿼리마다 불러 JPA식 이름을 모은다.
 *
 * `/queries/top`에는 이름이 없어 Top 3는 줄마다 문장 조회를 한 번씩 부른다(최대 3건, 캐시).
 * 이름이 없거나(목록에 없는 쿼리) 아직 못 받았거나 실패한 쿼리는 맵에 넣지 않는다. 화면은 그때
 * 테이블 이름으로 대신한다. 백엔드가 `TopQuery`에 이름을 넣어 주면 이 훅을 지운다.
 */
export function useQueryNames(databaseId: string | null, queryIds: string[]) {
  return useQueries({
    queries: queryIds.map((queryId) => ({
      ...queryStatementOptions(databaseId ?? '', queryId),
      enabled: databaseId !== null,
    })),
    combine: (results) => {
      const names = new Map<string, string>()
      results.forEach((result, index) => {
        const name = result.data?.name?.trim()
        if (name) names.set(queryIds[index], name)
      })
      return names
    },
  })
}
