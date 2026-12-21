import { useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import { asDashboardOverview } from '@/api/dashboardContract'
import { isEmptyResult } from '@/api/request'
import type { DashboardOverview } from '@/api/types'

/** 지표 갱신 주기 (ms). 와이어프레임 메타의 `10초마다 갱신` */
export const DASHBOARD_REFRESH_MS = 10_000

/**
 * 지표를 수집하지 않는 DB일 때의 코드.
 *
 * **지금 배포된 `/dashboard`는 이 코드를 주지 않는다.** 스펙의 404는 `CONNECTION_NOT_FOUND`
 * 하나이고, 이 예외는 `pg_stat_statements`를 읽는 쪽(`/metrics/live`와 1분 수집)에서만 난다.
 * 수집 전이면 `/dashboard`는 200에 빈 값(`-`·빈 점)을 주고, 위젯이 각자 "수집한 지표가
 * 아직 없습니다"를 보여 준다.
 *
 * 그래도 이 갈래를 남겨 둔다. 목이 "지표 없는 DB"를 이 코드로 흉내 내고, 백엔드가 나중에
 * 같은 코드를 주더라도 빈 화면으로 받으면 되기 때문이다.
 */
const NOT_COLLECTED = 'DASHBOARD_METRICS_NOT_FOUND'

/**
 * GET /api/databases/{databaseId}/dashboard: 대시보드 [대시보드] 탭 지표.
 *
 * 실시간 지표라 10초마다 다시 불러온다. 한 번에 다음을 받는다.
 * - `stats`: 지표 카드. 수집하지 않는 값은 `value: '-'`에 `note`로 이유가 온다(오류 카드)
 * - `responseTime`·`traffic`: 최근 24시간의 1분 값. 수집이 안 된 분은 점이 `null`이다
 * - `slowQueries`·`lockWaits`: 지금 값
 * - `spikeCauses`: 직전 30분의 중앙값·MAD로 찾은 튄 구간의 추정 원인
 *
 * 404는 연결을 못 찾았다는 뜻(`CONNECTION_NOT_FOUND`)이라 오류로 둔다. 코드까지 확인하는
 * 이유는 `NOT_COLLECTED`에 적어 뒀다.
 *
 * 본문 타입만 손으로 쓴 것을 쓴다. 이유는 `src/api/dashboardContract.ts`에 적어 뒀다.
 */
export function useDashboard(databaseId: string | null) {
  return useQuery({
    queryKey: ['dashboard', databaseId],
    queryFn: async (): Promise<DashboardOverview | null> => {
      const { data, error, response } = await api.GET('/api/databases/{databaseId}/dashboard', {
        params: { path: { databaseId: databaseId! } },
      })
      if (data) return asDashboardOverview(data)
      if (isEmptyResult(response, error, NOT_COLLECTED)) return null
      // 이 문구가 위젯·탭 안내로 그대로 보인다(dashboardPage). 백엔드 문장("요청을 처리할 수
      // 없습니다")만으로는 어느 패널이 실패했는지 알 수 없어 우리 문구를 쓴다
      throw new Error(`대시보드 지표를 불러오지 못했습니다 (${response.status})`)
    },
    enabled: databaseId !== null,
    // 지표를 수집하지 않는 DB(null)는 10초마다 다시 물어도 달라질 게 없어 갱신을 멈춘다
    refetchInterval: (query) => (query.state.data === null ? false : DASHBOARD_REFRESH_MS),
  })
}
