import { useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import { type ResourceCard, toResourceCards } from '@/api/resourceCards'
import type { ErrorResponse, ResourcesResponse } from '@/api/types'

import { DASHBOARD_REFRESH_MS } from './useDashboard'
import { useMonitoringConnectionId } from './useDatabases'

/** 조회 구간과 점 간격. 자원 카드의 `1시간 최대 …`와 맞춘다 */
const RANGE = '1h'
const STEP = '30s'

/** 고른 DB의 서버가 자원을 수집하는 서버가 아닐 때의 코드 */
const NOT_COLLECTED = 'MONITORING_NOT_COLLECTED'

/**
 * GET /api/monitoring/resources: [대시보드] 탭의 자원 카드 네 장
 * (CPU · 메모리 · 디스크 읽기 · DB 커넥션).
 *
 * 응답은 원시 시계열이고, 화면은 한도 대비 %로 다듬은 값을 쓴다. 그 사이는
 * `toResourceCards`(src/api/resourceCards.ts)가 메운다.
 *
 * 고른 DB를 `connectionId`로 넘긴다. 그 DB의 서버를 수집하지 않으면 404
 * `MONITORING_NOT_COLLECTED`인데, 오류가 아니라 "이 서버는 자원을 수집하지 않는다"는
 * 뜻이라 null을 돌려주고 카드가 그 이유를 적는다(DBDP-Server #60).
 *
 * 지표가 10초마다 바뀌므로 `useDashboard`와 같은 주기로 다시 불러온다. 실패하면 한 번만 더
 * 시도한다. 수집 장애(503)는 다시 물어도 같은 답이기 쉬운데, 갱신이 한 번 튄 것과 구분할 수
 * 없어 짧게 한 번만 재시도한다.
 */
export function useResourceCards(databaseId: string | null) {
  // 자원 지표 API는 연결 id를 받는다. 고른 서비스의 운영 연결로 바꾼다 (#183)
  const connectionId = useMonitoringConnectionId(databaseId)
  return useQuery({
    queryKey: ['resourceCards', connectionId, RANGE, STEP],
    queryFn: async (): Promise<ResourceCard[] | null> => {
      // 스펙에 아직 connectionId가 없어 변수에 담아 넘긴다(DBDP-Server #60)
      const query = { range: RANGE, step: STEP, connectionId: connectionId! }
      const { data, error, response } = await api.GET('/api/monitoring/resources', {
        params: { query },
      })
      if (data) return toResourceCards(data as ResourcesResponse)
      // 스펙에 400·503 응답 본문이 ResourcesResponse로 적혀 있지만 실제로는 ErrorResponse가 온다
      // (400 INVALID_MONITORING_RANGE, 503 MONITORING_UNAVAILABLE). 스펙이 고쳐지면 지운다
      const failure = error as ErrorResponse | undefined
      if (response.status === 404 && failure?.code === NOT_COLLECTED) return null
      throw new Error(failure?.message || `자원 지표를 불러오지 못했습니다 (${response.status})`)
    },
    enabled: connectionId !== null,
    refetchInterval: DASHBOARD_REFRESH_MS,
    retry: 1,
  })
}
