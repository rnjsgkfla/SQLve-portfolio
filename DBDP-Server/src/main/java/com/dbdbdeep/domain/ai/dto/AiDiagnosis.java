package com.dbdbdeep.domain.ai.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;
import tools.jackson.databind.JsonNode;

/**
 * 진단 응답: 판정, 이유 문장, 근거 목록.
 * query-check 모드에서는 에이전트의 결론(conclusion)과 DBA 레포트 원문(report)이 함께 온다. 다른 모드에서는 null.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AiDiagnosis(
        @Schema(description = "판정. NORMAL(개선 불필요) · FIX(쿼리 재작성 권고) · OPS_ACTION(운영 조치 우선) · NEEDS_REVIEW(근거 부족, 사람 검토)") Verdict verdict,
        @Schema(description = "판정 이유 문장") String reason,
        @Schema(description = "판정 근거 목록") List<AiSignal> signals,
        @Schema(description = "query-check 결론: rewrite_recommended · ops_action · no_issue · needs_review. 다른 모드는 null")
        String conclusion,
        @Schema(description = "query-check DBA 레포트 원문(dba_report). 형식은 DBDP-Agent docs/query-check.md 4절. 다른 모드는 null")
        JsonNode report) {

    /** 판정·이유·근거만 */
    public AiDiagnosis(Verdict verdict, String reason, List<AiSignal> signals) {
        this(verdict, reason, signals, null, null);
    }
}
