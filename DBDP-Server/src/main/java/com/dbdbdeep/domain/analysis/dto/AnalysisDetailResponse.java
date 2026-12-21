package com.dbdbdeep.domain.analysis.dto;

import com.dbdbdeep.domain.ai.dto.AiDiagnosis;
import com.dbdbdeep.domain.analysis.entity.AnalysisStatus;
import com.dbdbdeep.domain.pipeline.dto.StageEvent;
import com.dbdbdeep.domain.plan.dto.PlanSummary;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/** 분석 상세. 요약값과 AI 결과는 저장된 JSON을 그대로 내려준다(없으면 null) */
public record AnalysisDetailResponse(
        @Schema(description = "분석 ID") UUID analysisId,
        @Schema(description = "분석한 DB 연결 id. null이면 기본 대상 DB이거나 삭제된 연결") UUID connectionId,
        @Schema(description = "PENDING · RUNNING · DONE · FAILED · CANCELLED") AnalysisStatus status,
        @Schema(description = "분석한 SQL. sqlMasked면 상수를 가린 문장, 아니면 원문") String sql,
        @Schema(description = "SQL·실행계획·AI 결과·보고서의 상수를 가렸는지. 화면 가리기를 켰을 때(SQL_MASKING_ENABLED, 기본 꺼짐 #135) sqlRef로 만든 분석이거나 본인 분석이 아니면 true. 꺼져 있으면 늘 false. "
                + "true면 sql을 원문처럼 다시 쓰지 말고, 다시 분석은 sqlRef: a_<analysisId>로 한다") boolean sqlMasked,
        @Schema(description = "쿼리 개선 방향(#163). 입력하지 않았으면 null") String intent,
        @Schema(description = "분석 SQL 창에서 입력한 보고서 제목(#163). 입력하지 않았으면 null", nullable = true) String title,
        @Schema(description = "실패·취소 이유. FAILED·CANCELLED가 아니면 null") String errorMessage,
        @Schema(description = "접수 시각") OffsetDateTime createdAt,
        @Schema(description = "마지막 변경 시각") OffsetDateTime updatedAt,
        @Schema(description = "단계 이벤트 목록(SSE와 같은 형식)") List<StageEvent> stages,
        @Schema(description = "예상 실행계획 요약값(PlanSummary)", implementation = PlanSummary.class) JsonNode estimatedSummary,
        @Schema(description = "실측 실행계획 요약값(PlanSummary). 실측을 건너뛰면 null", implementation = PlanSummary.class) JsonNode measuredSummary,
        @Schema(description = "AI 진단 결과(AiDiagnosis). docs/ai-contract.md 참고", implementation = AiDiagnosis.class) JsonNode diagnosis,
        @Schema(description = "AI 에이전트 작업(query-check 모드). 다른 모드이거나 아직 접수 전이면 null") AiJobView aiJob,
        @Schema(description = "검증 단계에서 부른 Rewrite 결과 요약. 보고서 단계에 도달하기 전이면 null") RewriteView rewrite
) {
}
