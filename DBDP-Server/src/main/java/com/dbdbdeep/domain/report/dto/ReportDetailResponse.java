package com.dbdbdeep.domain.report.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import tools.jackson.databind.JsonNode;

/** 보고서 상세(R6·R7) */
public record ReportDetailResponse(
        ReportMeta meta,
        @Schema(description = "Report Builder v1.1 원문(가공하지 않음, 볼 권한에 따라 SQL 상수만 가림)") JsonNode report,
        @Schema(description = "요청·취소·결정 이력(시간순 전체)") List<ReportDecisionView> decisions,
        @Schema(description = "후보가 참고한 승인 사례 상세(#124). 후보가 없거나 사례를 찾지 못하면 null") ReportCaseDetail caseDetail,
        @Schema(description = "보고서 속 쿼리(#163). 화면은 이름·설명을 먼저 보여 주고 누르면 sql. 쿼리가 없으면 빈 목록") java.util.List<ReportQueryView> queries,
        @Schema(description = "승인 대상 후보(#160). 요청 때 고른 후보이고, DBA가 다른 후보를 승인하면 그 후보(#260). "
                + "요청 전이거나 후보가 없으면 null", nullable = true) SelectedCandidate selectedCandidate,
        @Schema(description = "검증을 통과한 개선 후보 전체(#260). 후보 ID 순서이고 첫 번째가 대표 후보. 후보가 없거나 Rewrite 결과가 없는 과거 보고서는 빈 목록")
        List<ReportCandidate> candidates,
        @Schema(description = "원본 실측 요약(PlanSummary, 분석 상세 measuredSummary와 같은 값). 실측을 건너뛰었거나 장애 보고서면 null",
                nullable = true, implementation = com.dbdbdeep.domain.plan.dto.PlanSummary.class) JsonNode baselineSummary,
        @Schema(description = "원본 실측 계획의 최대 행 수 추정 오차(q-error, 배). 계산하지 못하면 null", nullable = true)
        Double baselineMaxQError) {
}
