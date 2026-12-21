package com.dbdbdeep.domain.report.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Size;

/** 보고서로 내보내기 */
public record ReportExportRequest(
        @Schema(description = "보고서 제목(사용자가 튜닝을 요청하며 쓴 제목, 보고서 화면 맨 위). 비우면 분석 SQL 창에서 입력한 제목(#163), 그것도 없으면 SQL 첫 줄")
        @Size(max = 200, message = "title은 200자 이내입니다.") String title) {
}
