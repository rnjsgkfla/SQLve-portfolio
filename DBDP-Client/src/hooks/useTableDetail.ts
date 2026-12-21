import { useQuery } from '@tanstack/react-query'

import { api } from '@/api/client'
import type { components } from '@/api/schema'

import { useSchemaConnectionId } from './useDatabases'

export type TableDetail = components['schemas']['TableInfo']

/** "보여 줄 상세가 없다"는 뜻의 404 코드 */
const NOT_FOUND_CODES = new Set(['SCHEMA_NOT_FOUND', 'TABLE_NOT_FOUND'])

/**
 * GET /api/schema/tables/{name}: 테이블 상세(컬럼과 통계, PK·FK·UNIQUE, 인덱스).
 *
 * 스키마를 수집하지 않았거나 그 이름의 테이블이 없으면 404(`SCHEMA_NOT_FOUND`,
 * `TABLE_NOT_FOUND`)다. 둘 다 "보여 줄 상세가 없다"는 뜻이라 오류 대신 null을 돌려준다.
 * 코드까지 확인해서, 경로가 없어서 나는 404(배포 전 백엔드 등)는 그냥 오류로 둔다.
 *
 * `schema`는 넘기지 않으면 백엔드가 기본 스키마(public)에서 찾는다.
 * 고른 DB가 없거나(`connectionId`) 고른 테이블이 없으면(`name`) 요청하지 않는다.
 */
export function useTableDetail(databaseId: string | null, name: string | null, schema?: string) {
  // 고른 DB는 서비스 id다. 스키마 API는 연결 id만 받아 분석 연결(스테이징)로 바꾼다 (#183)
  const connectionId = useSchemaConnectionId(databaseId)
  return useQuery(tableDetailQuery(connectionId, name, schema))
}

/**
 * 위 훅이 쓰는 쿼리 설정. 여러 테이블을 한꺼번에 받는 `useTableDetails`도 같은 것을 쓴다.
 * 쿼리 키가 같아야 한쪽이 받아 둔 테이블을 다른 쪽이 다시 받지 않는다.
 */
export function tableDetailQuery(
  connectionId: string | null,
  name: string | null,
  schema?: string,
) {
  return {
    queryKey: ['tableDetail', connectionId, name, schema ?? null],
    queryFn: async (): Promise<TableDetail | null> => {
      const { data, error, response } = await api.GET(
        '/api/connections/{connectionId}/schema/tables/{name}',
        {
          params: {
            path: { connectionId: connectionId!, name: name! },
            query: schema ? { schema } : {},
          },
        },
      )
      if (data) return data
      if (response.status === 404 && NOT_FOUND_CODES.has(error?.code ?? '')) return null
      throw new Error(error?.message || `테이블 정보를 불러오지 못했습니다 (${response.status})`)
    },
    enabled: connectionId !== null && name !== null,
    staleTime: 5 * 60 * 1000,
  }
}
