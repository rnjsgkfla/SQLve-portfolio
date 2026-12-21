package com.dbdbdeep.domain.report.dto;

import com.dbdbdeep.domain.analysis.dto.RewriteView;
import io.swagger.v3.oas.annotations.media.Schema;
import tools.jackson.databind.JsonNode;

/**
 * 보고서에 싣는 개선 후보 하나(#260). 분석 상세의 rewrite.candidates[](검증을 통과한 후보)와 같은 값에
 * DBA가 보고서만으로 비교할 수 있도록 실측 계획의 q-error·참고 사례·영향 분석을 더했다.
 */
@Schema(description = "검증을 통과한 개선 후보. 후보 ID 순서이고 첫 번째가 대표 후보(report.rewrite.candidate)")
public record ReportCandidate(
        @Schema(description = "후보 ID. 대표 후보는 \"1\"") String candidateId,
        @Schema(description = "참고한 승인 사례 ID", nullable = true) String caseId,
        @Schema(description = "후보 SQL(볼 권한에 따라 상수를 가림)") String sql,
        @Schema(description = "바꾼 이유", nullable = true) String reason,
        @Schema(description = "그 사례의 검색 유사도(0~1). 모르면 null", nullable = true) Double retrievalScore,
        @Schema(description = "이 후보의 의미 검증") RewriteView.Verification verification,
        @Schema(description = "Rewrite 에이전트가 전달한 이 후보의 성능 비교", nullable = true) RewriteView.Performance performance,
        @Schema(description = "백엔드가 이 후보를 실측한 요약값(PlanSummary). 실측하지 않았으면 null", nullable = true,
                implementation = com.dbdbdeep.domain.plan.dto.PlanSummary.class) JsonNode measuredSummary,
        @Schema(description = "이 후보 실측 계획의 최대 행 수 추정 오차(q-error, 배). 계획이 없거나 계산하지 못하면 null",
                nullable = true) Double maxQError,
        @Schema(description = "이 후보가 참고한 사례 상세. 사례를 찾지 못하면 null", nullable = true) ReportCaseDetail caseDetail,
        @Schema(description = "이 후보 기준 영향받는 기존 쿼리(report.impact와 같은 모양). 대표 후보만 영향 분석을 해서 다른 후보는 null",
                nullable = true) JsonNode impact) {
}
