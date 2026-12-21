import { type QueryClient, queryOptions, useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import { findDatabase, toDatabaseSummary } from '@/api/connectionAdapter'
import type { DatabaseSummary } from '@/api/types'

/** 서비스 목록 쿼리 키. 연결 등록(`useCreateConnection`) 뒤 다시 불러올 때도 쓴다 */
export const SERVICES_QUERY_KEY = ['services'] as const

/** 엔진 필터 탭에 쓰는 개수. `all`과 엔진별 */
export interface EngineCounts {
  all: number
  POSTGRESQL: number
  MYSQL: number
  MARIADB: number
}

export interface DatabaseList {
  /** 엔진 필터 탭 숫자. 서버가 센 값이다 */
  counts: EngineCounts
  items: DatabaseSummary[]
}

/**
 * GET /api/services: 이 계정이 쓸 수 있는 서비스(DB 연결) 목록과 엔진별 개수.
 *
 * 연결 정보에 더해 카드가 쓰는 집계까지 함께 온다 — 테이블 수·크기(최신 스키마 수집 기준),
 * 개선 필요 쿼리 수(판정 FIX·OPS_ACTION), 최근 측정 시각, 최근 사용 여부.
 * 목록은 최근 사용 순, 그다음 이름 순이다.
 *
 * `engine`·`q` 필터는 서버도 받지만 넘기지 않는다. 탭과 검색어는 화면에서 걸러야 입력할 때마다
 * 바로 반응하고, 그렇게 걸러도 **엔진 탭 숫자는 서버가 센 `counts`를 쓰므로** 전체 기준으로
 * 맞는다. 목록이 커져 한 번에 받기 어려워지면 그때 서버 필터로 넘긴다.
 *
 * 등록된 연결이 없으면 빈 목록이 온다. 오류가 아니라 "아직 등록 안 함" 상태라서, 화면은
 * 목록을 비워 두고 `새 데이터베이스 연결 요청` 카드만 보여 준다.
 */
const servicesQuery = queryOptions({
  queryKey: SERVICES_QUERY_KEY,
  queryFn: async (): Promise<DatabaseList> => {
    // 스펙에 200만 적혀 있어 생성 타입의 `error`가 never다. 실패는 상태 코드로만 구분한다
    const result = await api.GET('/api/services')
    if (!result.data) {
      throw new Error(`DB 목록을 불러오지 못했습니다 (${result.response.status})`)
    }
    return {
      counts: toEngineCounts(result.data.counts),
      items: (result.data.items ?? []).map(toDatabaseSummary),
    }
  },
})

export function useDatabases() {
  return useQuery(servicesQuery)
}

/** 서버가 준 개수 묶음을 탭이 쓰는 모습으로. 빠진 엔진은 0 */
function toEngineCounts(counts: Record<string, number> | undefined): EngineCounts {
  return {
    all: counts?.all ?? 0,
    POSTGRESQL: counts?.POSTGRESQL ?? 0,
    MYSQL: counts?.MYSQL ?? 0,
    MARIADB: counts?.MARIADB ?? 0,
  }
}

/**
 * 고른 DB(서비스 id)를 스키마 API가 받는 연결 id로 바꾼다.
 *
 * 다른 API는 서비스 id를 받으면 서버가 역할에 맞는 연결을 고르지만, 스키마 API
 * (`/api/connections/{connectionId}/schema`)는 연결 id만 받는다(DBDP-Server#183). 분석과 같은
 * DB를 봐야 하므로 분석 연결(스테이징)을 쓴다. 목록에 없는 값은 이미 연결 id라고 보고 그대로 둔다.
 * 목록을 받기 전에는 어느 쪽인지 몰라 null을 돌려준다(요청하지 않음).
 */
export function useSchemaConnectionId(databaseId: string | null): string | null {
  return useRoleConnectionId(databaseId, 'connectionId')
}

/** 고른 DB(서비스 id)를 모니터링 연결 id(운영)로 바꾼다. 연결 id를 받는 자원 지표 API에 쓴다 */
export function useMonitoringConnectionId(databaseId: string | null): string | null {
  return useRoleConnectionId(databaseId, 'monitoringConnectionId')
}

/**
 * 버튼을 누른 순간(뮤테이션 안)에 연결 id가 필요할 때 쓴다. 목록을 아직 못 받았으면 받아 온 뒤 바꾼다.
 * 목록을 받지 못하면 받은 값을 그대로 쓴다(이미 연결 id일 수 있다).
 */
export async function resolveSchemaConnectionId(queryClient: QueryClient, databaseId: string) {
  const list = await queryClient.ensureQueryData(servicesQuery).catch(() => null)
  return findDatabase(list?.items, databaseId)?.connectionId || databaseId
}

function useRoleConnectionId(
  databaseId: string | null,
  role: 'connectionId' | 'monitoringConnectionId',
): string | null {
  const { data, isSuccess, isError } = useDatabases()
  if (!databaseId) return null
  if (!isSuccess) return isError ? databaseId : null
  return findDatabase(data.items, databaseId)?.[role] || databaseId
}
