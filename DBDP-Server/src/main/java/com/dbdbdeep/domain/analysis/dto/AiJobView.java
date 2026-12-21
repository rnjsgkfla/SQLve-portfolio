package com.dbdbdeep.domain.analysis.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import tools.jackson.databind.JsonNode;

/** 분석이 맡긴 AI 에이전트 작업 */
@Schema(description = "AI 에이전트 작업")
public record AiJobView(
        @Schema(description = "에이전트 종류") String agent,
        @Schema(description = "에이전트 작업 id") String jobId,
        @Schema(description = "queued · running · done · failed · cancelled") String status,
        @Schema(description = "실패 코드(target_unreachable, db_unreachable, model_error, invalid_report, internal_error). 없으면 null")
        String errorCode,
        @Schema(description = "끝난 뒤 에이전트 응답 원문(dba_report, rewrite_request, usage, error). 진행 중이면 null")
        JsonNode result
) {
}
