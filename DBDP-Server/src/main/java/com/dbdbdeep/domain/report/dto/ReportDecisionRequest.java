package com.dbdbdeep.domain.report.dto;

import com.dbdbdeep.domain.report.entity.DecisionChoice;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

/** DBA 결정 */
public record ReportDecisionRequest(
        @Schema(description = "후보 있음: HOLD·REJECT·APPROVE, 후보 없음: HOLD·NO_ACTION·START_TUNING")
        @NotNull(message = "choice를 입력하세요.") DecisionChoice choice,
        @Schema(description = "DBA가 요청자에게 남기는 코멘트(보고서 하단 결정 칸). HOLD·REJECT·NO_ACTION은 필수") @Size(max = 1000, message = "comment는 1000자 이내입니다.") String comment,
        @Schema(description = "보고 있던 보고서 버전(meta.reportVersion)") @NotNull(message = "reportVersion을 입력하세요.") Integer reportVersion,
        @Schema(description = "보고 있던 승인 대상 해시(report.approval_target.target_hash). 후보가 없으면 null") String targetHash,
        @Schema(description = "APPROVE에서 승인할 후보 ID(#260, candidates[].candidateId). 없으면 요청 때 고른 후보. "
                + "APPROVE가 아니면 쓰지 않는다", nullable = true)
        @Size(max = 20, message = "candidateId는 20자 이내입니다.") String candidateId) {
}
