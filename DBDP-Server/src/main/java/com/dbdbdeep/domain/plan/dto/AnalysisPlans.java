package com.dbdbdeep.domain.plan.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.UUID;

/**
 * 진단 에이전트·보고서에 넘기는 분석 1건의 실행계획(#120). 앱 DB에 저장된 값이며 화면 API와 같은 변환 결과다.
 * 보고서의 실행계획 부분은 이 값으로 채운다.
 *
 * @param analysisId            분석 요청 id. 받은 쪽은 진단·보고서가 같은 분석인지 이것으로 확인한다
 * @param sqlHash               SQL 원문의 SHA-256. 다른 분석이라도 같으면 같은 쿼리다
 * @param estimated             예상 실행계획(EXPLAIN)
 * @param measured              실측 실행계획(EXPLAIN ANALYZE). 없으면 null
 * @param measuredSkippedReason 실측이 없는 이유: production(운영 DB), incident(자동 감지 장애 진행 중), timeout(시간 초과), not_measured(기록 없음). 있으면 null
 */
public record AnalysisPlans(
        @JsonProperty("analysis_id") UUID analysisId,
        @JsonProperty("sql_hash") String sqlHash,
        Plan estimated,
        Plan measured,
        @JsonProperty("measured_skipped_reason") String measuredSkippedReason) {

    /**
     * 계획 하나.
     *
     * @param planId    analysis_plan의 id
     * @param truncated 노드가 상한을 넘어 뒤쪽 노드를 뺐는지. 요약값은 자르기 전 루트 기준 그대로다
     */
    public record Plan(
            @JsonProperty("plan_id") Long planId,
            String kind,
            PlanNode root,
            PlanSummary summary,
            boolean truncated) {
    }
}
