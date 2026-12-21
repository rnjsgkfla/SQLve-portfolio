package com.dbdbdeep.domain.analysis.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import com.dbdbdeep.domain.analysis.entity.AnalysisStatus;
import java.util.UUID;

/** 분석 접수 응답(202) */
public record AnalysisCreatedResponse(
        @Schema(description = "분석 ID. SSE 구독과 조회에 사용") UUID analysisId,
        @Schema(description = "접수 직후 상태(PENDING)") AnalysisStatus status) {
}
