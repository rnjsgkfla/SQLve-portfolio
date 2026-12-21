import { useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import { type LiveSeries, toLiveSeries } from '@/api/liveSeries'
import { isEmptyResult } from '@/api/request'

/** 부하(응답시간·QPS·TPS) 갱신 주기 (ms) */
export const LIVE_METRICS_MS = 2_000
/** 실패한 뒤에는 이 간격으로 다시 묻는다 (ms). 2초마다 두드리지 않는다 */
const FAILED_RETRY_MS = 30_000

/** 지표를 수집하지 않는 DB일 때의 코드. 대시보드 지표(`useDashboard`)와 같다 */
const NOT_COLLECTED = 'DASHBOARD_METRICS_NOT_FOUND'

/**
 * GET /api/databases/{databaseId}/metrics/live: 최근 5분의 응답시간·QPS·TPS (2초 간격).
 *
 * 응답 형식은 `GET /api/monitoring/resources`와 같다(`ResourcesResponse`).
 * series는 `response`(ms, 그 사이 끝난 SQL의 평균) · `qps`(초당 끝난 SQL) · `tps`(초당 커밋)다.
 *
 * **처음 요청하면 백엔드가 그때 수집을 시작하므로 점이 0개다.** 2초 뒤부터 한 점씩 쌓이고,
 * 1분 동안 요청이 없으면 수집을 멈춘다. 수집이 안 된 구간과 끝난 SQL이 없는 구간은
 * 점이 없다(0으로 채우지 않음).
 *
 * `pg_stat_statements`가 없는 DB면(404 `DASHBOARD_METRICS_NOT_FOUND`) null을 돌려준다.
 * 연결을 못 찾은 404(`CONNECTION_NOT_FOUND`)는 뜻이 달라서 오류로 둔다.
 */
export function useLiveMetrics(databaseId: string | null) {
  return useQuery({
    queryKey: ['liveMetrics', databaseId],
    queryFn: async (): Promise<LiveSeries[] | null> => {
      const { data, error, response } = await api.GET('/api/databases/{databaseId}/metrics/live', {
        params: { path: { databaseId: databaseId! } },
      })
      if (data) return toLiveSeries(data)
      if (isEmptyResult(response, error, NOT_COLLECTED)) return null
      throw new Error(`실시간 지표를 불러오지 못했습니다 (${response.status})`)
    },
    enabled: databaseId !== null,
    refetchInterval: ({ state }) => (state.status === 'error' ? FAILED_RETRY_MS : LIVE_METRICS_MS),
    retry: 1,
  })
}
