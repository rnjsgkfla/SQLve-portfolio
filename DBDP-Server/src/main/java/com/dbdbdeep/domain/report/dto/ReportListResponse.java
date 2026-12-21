package com.dbdbdeep.domain.report.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import java.util.Map;

/** 보고서 목록(R4) */
public record ReportListResponse(
        List<ReportListItem> items,
        @Schema(description = "같은 scope·q·updatedSince 안에서 상태 필터를 빼고 센 상태별 건수(탭 숫자). 0건 상태도 0으로 온다")
        Map<String, Long> counts,
        int page,
        int size,
        long totalElements) {
}
