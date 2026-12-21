import { type AnalysisSource, toAnalysisSource } from '@/api/analysisSource'
import type { ResponsePoint, TopQuery } from '@/api/types'

/** 분석 버튼을 누를 수 없는 이유 */
export const NOT_ANALYZABLE =
  '상수가 $1로 바뀌었거나 조회문이 아니라 이 쿼리는 바로 분석할 수 없습니다'

/**
 * 산점도·Top 3의 쿼리를 SQL 입력 화면에 채울 값으로 바꾼다. 분석할 수 없으면 null.
 *
 * 두 API가 주는 `query`는 `pg_stat_statements`의 정규화 문장이라 상수가 `$1`로 바뀌어 있다.
 * 다른 화면의 쿼리 문장(`maskedSql`)과 **보여 주는 쪽에서는 같은 것**이라, 그 자리에 넣어
 * 공통 규칙(`toAnalysisSource`)을 그대로 쓴다. 분석은 서버가 가진 원문(`sqlRef`)으로 한다.
 *
 * 백엔드가 분석할 수 있다고 본 쿼리에만 `sqlRef`를 주므로, 없으면 `null`이 되어 버튼이 막힌다.
 *
 * 입력 화면에는 참조가 가리키는 문장 전체(`maskedSql`)를 채운다. `query`는 목록용으로 한 줄·80자에서
 * 잘려 있어 그대로 넣으면 SQL 뒷부분이 사라진다(#167). `maskedSql`을 주기 전 백엔드면 `query`를 쓴다.
 */
export function toQuerySource(query: ResponsePoint | TopQuery): AnalysisSource | null {
  return toAnalysisSource({ sqlRef: query.sqlRef, maskedSql: query.maskedSql ?? query.query })
}
