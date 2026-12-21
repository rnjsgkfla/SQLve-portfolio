package com.dbdbdeep.domain.report.dto;

import com.dbdbdeep.domain.analysis.dto.RewriteView;
import io.swagger.v3.oas.annotations.media.Schema;

/** 승인 요청 때 고른 후보(#160). 보고서 본문은 대표 후보 기준이므로 승인 대상 칸은 이 값으로 그린다 */
@Schema(description = "승인 대상으로 고른 후보. 요청 전이거나 후보가 없는 보고서면 null")
public record SelectedCandidate(
        @Schema(description = "후보 ID. 대표 후보는 \"1\"") String candidateId,
        @Schema(description = "참고한 승인 사례 ID", nullable = true) String caseId,
        @Schema(description = "요청 시점에 기록한 후보 SQL(볼 권한에 따라 상수를 가림)") String sql,
        @Schema(description = "이 후보의 의미 검증", nullable = true) RewriteView.Verification verification,
        @Schema(description = "Rewrite 에이전트가 전달한 이 후보의 성능 비교", nullable = true) RewriteView.Performance performance) {
}
