package com.dbdbdeep.domain.report.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Size;

/** DBA에게 요청 */
public record ReportRequestBody(
        @Schema(description = "요청 메모(선택, 빈 문자열 허용). 요청자가 DBA에게 남기는 메모로, 보고서 하단 '요청 메모'에 나온다. 보고서 제목이 아니다")
        @Size(max = 1000, message = "memo는 1000자 이내입니다.") String memo,
        @Schema(description = "승인 대상으로 고를 후보 ID(#160, 분석 상세 rewrite.candidates[].proposal.candidateId). "
                + "없으면 대표 후보 \"1\". 이 보고서의 후보가 아니면 400, 검증을 통과하지 않은 후보면 409 REPORT_NOT_VERIFIED. "
                + "후보가 없는 보고서에는 주지 않는다")
        @Size(max = 20) String candidateId) {

    public ReportRequestBody(String memo) {
        this(memo, null);
    }
}
