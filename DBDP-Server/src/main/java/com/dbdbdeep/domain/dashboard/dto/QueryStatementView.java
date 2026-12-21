package com.dbdbdeep.domain.dashboard.dto;

import io.swagger.v3.oas.annotations.media.Schema;

/**
 * 대시보드 쿼리(queryId) 하나의 전체 문장. 산점도·상위 쿼리의 query는 한 줄·80자 목록용이고 sqlRef가 없는 쿼리는 maskedSql도
 * 비어 있어, 분석 화면에 채울 문장을 누를 때 따로 받는다.
 */
@Schema(description = "대시보드 쿼리 하나의 전체 문장. SQL 입력 화면에 채운다")
public record QueryStatementView(
        @Schema(description = "pg_stat_statements queryid(문자열)") String queryId,
        @Schema(description = "서비스 쿼리 id(지문). 서비스 쿼리 목록에 없으면 null", nullable = true) String serviceQueryId,
        @Schema(description = "JPA식 이름(서비스 쿼리 목록). 없으면 null", nullable = true) String name,
        @Schema(description = "입력란에 채울 SQL. 상수가 든 실제 문장이 있으면 그것, 없으면 $n 전체 문장. "
                + "화면 가리기가 켜져 있으면 null(sqlRef로 분석)", nullable = true) String sql,
        @Schema(description = "상수를 가린 문장(화면 표시용)") String maskedSql,
        @Schema(description = "sql이 $1 같은 자리표시를 품은 문장이면 true. 값을 넣어야 분석된다") boolean hasParameters,
        @Schema(description = "sql이 저장 길이(500자)에서 잘린 $n 문장이면 true. 그대로는 분석이 실패할 수 있다") boolean truncated,
        @Schema(description = "SQL 분석 요청에 sql 대신 보낼 참조. 실제 문장이 있는 조회문만, 30분 유효", nullable = true)
        String sqlRef) {
}
