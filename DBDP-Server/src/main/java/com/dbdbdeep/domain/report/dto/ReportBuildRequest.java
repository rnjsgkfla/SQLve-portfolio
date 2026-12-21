package com.dbdbdeep.domain.report.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import tools.jackson.databind.JsonNode;

/**
 * POST /v1/reports/build 본문(DBDP-Agent docs/reporting.md). 필드 이름은 snake_case.
 *
 * @param payload 완료된 에이전트의 HTTP 응답 원문
 * @param plans   백엔드가 저장한 실행계획(AnalysisPlans, #120). 보고서의 실행계획 부분은 이 값으로 채운다.
 *                분석 경로만 있고 장애(incident) 경로는 null(본문에서 빠짐)
 */
public record ReportBuildRequest(
        @JsonProperty("report_id") String reportId,
        @JsonProperty("report_version") int reportVersion,
        @JsonProperty("created_at") String createdAt,
        @JsonProperty("source_type") String sourceType,
        @JsonProperty("source_id") String sourceId,
        Entry entry,
        JsonNode payload,
        @JsonInclude(JsonInclude.Include.NON_NULL) JsonNode plans) {

    /** 실행계획 없이(장애 경로) */
    public ReportBuildRequest(String reportId, int reportVersion, String createdAt, String sourceType, String sourceId,
                              Entry entry, JsonNode payload) {
        this(reportId, reportVersion, createdAt, sourceType, sourceId, entry, payload, null);
    }

    /** 같은 입력에 payload만 바꾼다(Rewrite 결과·미검증 문구) */
    public ReportBuildRequest withPayload(String sourceType, String sourceId, JsonNode newPayload) {
        return new ReportBuildRequest(reportId, reportVersion, createdAt, sourceType, sourceId, entry, newPayload, plans);
    }

    /**
     * 진단 진입 정보. target_id는 도구 세션의 대상 id와 같아야 한다.
     *
     * @param intent query_check의 작성 의도
     * @param alert  incident에 보낸 경보(source, text, sql, severity). query_check면 null
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Entry(
            String type,
            @JsonProperty("target_id") String targetId,
            String environment,
            String intent,
            JsonNode alert) {
    }
}
