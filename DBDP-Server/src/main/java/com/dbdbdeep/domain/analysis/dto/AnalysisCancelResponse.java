package com.dbdbdeep.domain.analysis.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.UUID;

/** 취소 접수 응답. 실제로 멈추면 SSE로 FAILED 이벤트(메시지 "사용자가 분석을 취소했습니다.")가 오고 상태는 CANCELLED */
public record AnalysisCancelResponse(
        @Schema(description = "분석 ID") UUID analysisId,
        @Schema(description = "CANCELLING: 취소를 요청함. 진행 중인 단계가 멈추면 CANCELLED") String status
) {
}
