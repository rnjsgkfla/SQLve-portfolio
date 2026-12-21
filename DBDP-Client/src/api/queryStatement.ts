import { getJson } from './request'
import type { QueryStatement } from './types'

/**
 * GET /api/databases/{databaseId}/queries/{queryId}/statement: 대시보드 쿼리 하나의 전체 문장과 JPA식 이름.
 * 스펙에 들어오면 `api` 클라이언트로 바꾼다(`getJson` 설명 참고)
 */
export function fetchQueryStatement(databaseId: string, queryId: string) {
  return getJson<QueryStatement>(
    `/api/databases/${encodeURIComponent(databaseId)}/queries/${encodeURIComponent(queryId)}/statement`,
  )
}
