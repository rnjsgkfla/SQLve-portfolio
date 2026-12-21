package com.dbdbdeep.domain.ai.dto;

import com.dbdbdeep.domain.plan.dto.PlanView;
import java.util.UUID;

/** 개선안 검증 요청. 1-A는 stub만 있고 파이프라인에서 호출하지 않는다. */
public record AiVerifyRequest(
        UUID analysisId,
        String originalSql,
        String candidateSql,
        PlanView originalPlan,
        PlanView candidatePlan
) {
}
