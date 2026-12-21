import { useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import type { components } from '@/api/schema'

import { useSchemaConnectionId } from './useDatabases'

export type SchemaSnapshot = components['schemas']['SchemaSnapshotResponse']
export type TableSummary = components['schemas']['TableSummary']

/** 스키마 요약 쿼리 키. 수집(`useSyncSchema`) 뒤 캐시를 바꿀 때도 쓴다 */
export function schemaQueryKey(connectionId: string | null) {
  return ['schema', connectionId] as const
}

/**
 * GET /api/schema: 대상 DB의 최신 스키마 요약(테이블 목록).
 *
 * 한 번도 수집하지 않았으면 404 `SCHEMA_NOT_FOUND`가 온다. 이건 고장이 아니라
 * "아직 수집 안 함" 상태라서 오류로 던지지 않고 null을 돌려준다. 화면은 null일 때
 * 수집 버튼(`useSyncSchema`)을 보여 준다.
 *
 * 코드까지 확인해서, 경로가 없어서 나는 404(배포 전 백엔드 등)는 그냥 오류로 둔다.
 *
 * **고른 연결의 스키마를 받는다.** `connectionId`를 비우면 백엔드가 서버 설정의 기본
 * 대상 DB를 쓰므로, 고른 것과 다른 DB의 테이블이 보인다. 고른 DB가 없으면 요청하지 않는다.
 *
 * 스키마는 수집할 때만 바뀌므로 자동 갱신은 걸지 않는다.
 */
export function useSchema(databaseId: string | null) {
  // 고른 DB는 서비스 id다. 스키마 API는 연결 id만 받아 분석 연결(스테이징)로 바꾼다 (#183)
  const connectionId = useSchemaConnectionId(databaseId)
  return useQuery({
    queryKey: schemaQueryKey(connectionId),
    queryFn: async (): Promise<SchemaSnapshot | null> => {
      const { data, error, response } = await api.GET('/api/connections/{connectionId}/schema', {
        params: { path: { connectionId: connectionId! } },
      })
      if (data) return data
      if (response.status === 404 && error?.code === 'SCHEMA_NOT_FOUND') return null
      throw new Error(error?.message || `스키마를 불러오지 못했습니다 (${response.status})`)
    },
    enabled: connectionId !== null,
    staleTime: 5 * 60 * 1000,
  })
}
