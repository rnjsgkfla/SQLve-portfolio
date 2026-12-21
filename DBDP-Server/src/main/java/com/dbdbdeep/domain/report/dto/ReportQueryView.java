package com.dbdbdeep.domain.report.dto;

import io.swagger.v3.oas.annotations.media.Schema;

/** 보고서 화면의 쿼리 한 줄(#163): 이름·설명을 먼저 보여 주고, 누르면 원문 */
public record ReportQueryView(
        @Schema(description = "SUBJECT(분석·진단 대상 쿼리) · AFFECTED(영향받는 기존 쿼리)") String role,
        @Schema(description = "pg_stat_statements queryid(문자열, 내부 식별용). 사용자가 입력한 SQL이면 null", nullable = true) String queryId,
        @Schema(description = "쿼리 이름. 에이전트가 붙인 이름이 처음 생기면 저장해 계속 쓴다. 아직 없으면 null", nullable = true) String name,
        @Schema(description = "AI가 쓴 이 쿼리 설명(영향받는 쿼리는 claim). 없으면 null", nullable = true) String description,
        @Schema(description = "원문. 화면 가리기를 켰을 때(SQL_MASKING_ENABLED, 기본 꺼짐) 상수를 가린다. 찾지 못하면 null", nullable = true) String sql,
        @Schema(description = "sql의 출처: INPUT(보고서의 원문) · EXAMPLE(실행 중에 잡은 실제 문장, #136) · NORMALIZED(상수가 $n인 대표 문장, 값 없음). sql이 null이면 null", nullable = true) String sqlKind,
        @Schema(description = "서비스 도메인(쿼리 목록의 폴더, #211). 미분류이거나 찾지 못하면 null", nullable = true) String folder) {
}
