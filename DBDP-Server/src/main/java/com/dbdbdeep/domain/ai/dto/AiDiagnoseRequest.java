package com.dbdbdeep.domain.ai.dto;

import com.dbdbdeep.domain.plan.dto.AnalysisPlans;
import com.dbdbdeep.domain.plan.dto.PlanView;
import com.dbdbdeep.domain.schema.dto.SchemaSummary;
import com.fasterxml.jackson.annotation.JsonIgnore;
import java.util.UUID;

/**
 * 진단 요청.
 * 실행계획은 A6 변환 결과(노드 트리 + 요약값)로 보낸다. 원본 JSON은 앱 DB plan_json에 있다.
 * measuredPlan은 실측 시간 초과 시 null, schemaSummary는 스키마를 수집한 적이 없으면 null.
 * toolSession은 MCP 도구 세션(http·query-check 모드에서만). stub 모드거나 발급에 실패하면 null이고, 에이전트는 도구 없이 진단한다.
 * intent는 사용자가 적은 쿼리 작성 의도. 없으면 null.
 * plans는 저장된 계획에 id를 붙인 것(#120). query-check 본문에만 넣고, 기존 /diagnose 본문에는 넣지 않는다.
 */
public record AiDiagnoseRequest(
        UUID analysisId,
        String sql,
        PlanView estimatedPlan,
        PlanView measuredPlan,
        ServiceProfile serviceProfile,
        SchemaSummary schemaSummary,
        AiToolSession toolSession,
        String intent,
        @JsonIgnore AnalysisPlans plans
) {

    /** 저장된 계획 없이 */
    public AiDiagnoseRequest(UUID analysisId, String sql, PlanView estimatedPlan, PlanView measuredPlan,
                             ServiceProfile serviceProfile, SchemaSummary schemaSummary, AiToolSession toolSession,
                             String intent) {
        this(analysisId, sql, estimatedPlan, measuredPlan, serviceProfile, schemaSummary, toolSession, intent, null);
    }

    /** 의도 없이 */
    public AiDiagnoseRequest(UUID analysisId, String sql, PlanView estimatedPlan, PlanView measuredPlan,
                             ServiceProfile serviceProfile, SchemaSummary schemaSummary, AiToolSession toolSession) {
        this(analysisId, sql, estimatedPlan, measuredPlan, serviceProfile, schemaSummary, toolSession, null, null);
    }

    /** 도구 세션 없이 */
    public AiDiagnoseRequest(UUID analysisId, String sql, PlanView estimatedPlan, PlanView measuredPlan,
                             ServiceProfile serviceProfile, SchemaSummary schemaSummary) {
        this(analysisId, sql, estimatedPlan, measuredPlan, serviceProfile, schemaSummary, null, null, null);
    }

    /** 판정에 쓸 계획: 실측이 있으면 실측, 없으면 예상 */
    @JsonIgnore
    public PlanView primaryPlan() {
        return measuredPlan != null ? measuredPlan : estimatedPlan;
    }
}
