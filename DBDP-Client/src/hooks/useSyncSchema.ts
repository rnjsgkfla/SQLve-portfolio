import { useMutation, useQueryClient } from '@tanstack/react-query'

import { api } from '@/api/client'

import { resolveSchemaConnectionId, useSchemaConnectionId } from './useDatabases'
import { schemaQueryKey, type SchemaSnapshot } from './useSchema'

/**
 * POST /api/connections/{connectionId}/schema/sync: 고른 DB 카탈로그에서 스키마를 다시 수집한다.
 *
 * 응답이 새 요약이라 그대로 스키마 캐시에 넣는다(다시 조회하지 않는다). 테이블 상세는
 * 컬럼·통계가 함께 바뀌므로 캐시를 버려 다음에 열 때 새로 받게 한다.
 *
 * 수집 실패(503 `SCHEMA_COLLECT_FAILED`)는 백엔드가 준 문장을 그대로 던져 화면에 보여 준다.
 * TPC-DS 기준 1초 이내라 동기로 처리한다(백엔드 스펙).
 */
export function useSyncSchema(databaseId: string | null) {
  // 고른 DB는 서비스 id다. 스키마 API는 연결 id만 받아 분석 연결(스테이징)로 바꾼다 (#183)
  const connectionId = useSchemaConnectionId(databaseId)
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (): Promise<SchemaSnapshot> => {
      if (!databaseId) throw new Error('분석 대상 DB를 먼저 고르세요.')
      // 목록을 받기 전에 눌러도 서비스 id를 연결 id로 바꿔 보낸다
      const target = connectionId ?? (await resolveSchemaConnectionId(queryClient, databaseId))
      const { data, error, response } = await api.POST(
        '/api/connections/{connectionId}/schema/sync',
        { params: { path: { connectionId: target } } },
      )
      if (!data) {
        throw new Error(error?.message || `스키마를 수집하지 못했습니다 (${response.status})`)
      }
      return data
    },
    onSuccess: (snapshot) => {
      queryClient.setQueryData(schemaQueryKey(connectionId), snapshot)
      void queryClient.invalidateQueries({ queryKey: ['tableDetail'] })
    },
  })
}
