package com.dbdbdeep.domain.targetdb.dto;

/**
 * 대상 DB에서 받은 실행계획.
 *
 * @param planJson  EXPLAIN (FORMAT JSON) 결과 원본
 * @param elapsedMs EXPLAIN 호출에 걸린 시간. MEASURED는 쿼리 실행 시간을 포함한다
 */
public record PlanResult(ExplainMode mode, String planJson, long elapsedMs) {
}
