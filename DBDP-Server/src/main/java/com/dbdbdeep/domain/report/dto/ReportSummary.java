package com.dbdbdeep.domain.report.dto;

import com.dbdbdeep.domain.report.entity.AnalysisReport;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.UUID;

/** 보고서 목록 한 줄 */
public record ReportSummary(
        UUID reportId,
        @Schema(description = "분석의 보고서면 분석 id") UUID analysisId,
        @Schema(description = "운영 진단의 보고서면 진단 id") UUID incidentId,
        int reportVersion,
        @Schema(description = "query_check · monitoring · rewrite") String sourceType,
        String sourceId,
        @Schema(description = "선행 진단 분기: closed · ops_report · tuning_agent · human_review") String nextRoute,
        Instant createdAt,
        @Schema(description = "보고서 제목(#163). 보고서로 내보낼 때 입력한 제목, 없으면 분석 SQL 창에서 입력한 제목. 둘 다 없으면 null", nullable = true) String title) {

    public static ReportSummary of(AnalysisReport r, String nextRoute) {
        return of(r, nextRoute, null);
    }

    /** analysisTitle: 분석 SQL 창에서 입력한 제목. 보고서에 제목이 없을 때만 쓴다 */
    public static ReportSummary of(AnalysisReport r, String nextRoute, String analysisTitle) {
        return new ReportSummary(r.getReportId(), r.getAnalysisId(), r.getIncidentId(), r.getReportVersion(), r.getSourceType(),
                r.getSourceId(), nextRoute, r.getCreatedAt(), r.getTitle() != null ? r.getTitle() : analysisTitle);
    }
}
