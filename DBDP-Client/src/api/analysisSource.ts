import type { AnalyzableQuery } from './types'

/** SQL 입력 화면에 채울 쿼리 */
export interface AnalysisSource {
  /** 보여 줄 SQL. `sqlRef`가 있으면 서버가 준 문장(`maskedSql`). Server#135 뒤로는 원문이고, 정규화 문장이면 `$1`이 남는다 */
  sql: string
  /** 원문 대신 보낼 참조. 직접 쓴 SQL처럼 고칠 수 있는 원문이면 null */
  sqlRef: string | null
}

/** 이미 분석한 SQL의 참조. 원문을 몰라도 다시 분석할 수 있다 */
export function analysisRef(analysisId: string) {
  return `a_${analysisId}`
}

/** 대시보드·ERD 쿼리를 SQL 입력 화면에 채울 값으로 바꾼다. 분석할 수 없으면 null */
export function toAnalysisSource(query: AnalyzableQuery): AnalysisSource | null {
  if (query.sqlRef) return { sql: query.maskedSql ?? '', sqlRef: query.sqlRef }
  // 참조 필드가 있는데 비어 있으면(null) 서버가 분석할 수 없다고 한 쿼리다 (유지보수 작업, 잘린 원문)
  if (query.sqlRef === undefined && query.sql) return { sql: query.sql, sqlRef: null }
  return null
}
