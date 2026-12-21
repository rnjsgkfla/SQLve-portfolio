package com.dbdbdeep.domain.dbservice.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import java.util.Map;

/** 서비스 선택 화면 목록 */
@Schema(description = "서비스 목록과 엔진별 개수")
public record ServiceListResponse(
        @Schema(description = "검색어(q)만 적용한 개수. all과 엔진별(POSTGRESQL·MYSQL·MARIADB). 상단 필터 숫자") Map<String, Integer> counts,
        @Schema(description = "검색어·엔진 필터를 적용한 목록. 최근 사용 순, 그다음 이름 순") List<ServiceSummary> items
) {
}
