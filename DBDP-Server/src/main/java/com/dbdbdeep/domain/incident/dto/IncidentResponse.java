package com.dbdbdeep.domain.incident.dto;

import com.dbdbdeep.domain.incident.entity.Incident;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/** 운영 진단 상세 */
public record IncidentResponse(
        UUID incidentId,
        String symptom,
        String sql,
        String severity,
        @Schema(description = "RUNNING · DONE · FAILED · CANCELLED · SKIPPED(자동 장애에서 진단을 부르지 않음)") String status,
        String requestedBy,
        @Schema(description = "에이전트 진단 id(dg_...)") String agentId,
        @Schema(description = "queued · running · done · failed · cancelled") String agentStatus,
        String errorCode,
        String errorMessage,
        @Schema(description = "진행(turn, max_turns). 진행 중일 때만") JsonNode progress,
        @Schema(description = "다음 단계 분기(에이전트의 4.6 규칙 결과). done일 때만") JsonNode route,
        @Schema(description = "Monitoring 보고서 원문(primary_cause, causal_chain, evidence 등). done일 때만") JsonNode diagnosis,
        @Schema(description = "공통 보고서 id. 아직 없으면 null") UUID reportId,
        @Schema(description = "USER(사용자 신고) · AUTO(자동 감지, #109)") String source,
        @Schema(description = "진단 대상 등록 연결. null이면 기본 대상", nullable = true) UUID connectionId,
        @Schema(description = "자동 감지 규칙(CPU, MEMORY, CONNECTIONS, LOCK_WAIT, IDLE_TRANSACTION, SLOW_QUERIES). USER는 빈 배열")
        java.util.List<String> rules,
        @Schema(description = "처음 감지한 시각. USER는 null") Instant detectedAt,
        @Schema(description = "마지막으로 이상을 본 시각. USER는 null") Instant lastSeenAt,
        @Schema(description = "회복 시각. 진행 중이거나 USER면 null") Instant resolvedAt,
        @Schema(description = "진단을 부르지 않은 이유(status=SKIPPED일 때)") String diagnosisNote,
        @Schema(description = "감지 순간 증거: 걸린 규칙, 지표 10분, 슬로우 쿼리(가린 SQL)·락 사슬·방치 트랜잭션. USER는 null")
        JsonNode evidence,
        Instant createdAt,
        Instant updatedAt) {

    public static IncidentResponse of(Incident i, JsonNode result, UUID reportId) {
        return of(i, result, reportId, null, i.getSqlText(), i.getErrorMessage());
    }

    /** sql·errorMessage는 가린 값을 받는다(#121) */
    public static IncidentResponse of(Incident i, JsonNode result, UUID reportId, JsonNode evidence, String sql,
                                      String errorMessage) {
        JsonNode r = result == null ? null : result;
        return new IncidentResponse(i.getId(), i.getSymptom(), sql, i.getSeverity(), i.getStatus().name(),
                i.getRequestedBy(), i.getAgentId(), i.getAgentStatus(), i.getErrorCode(), errorMessage,
                field(r, "progress"), field(r, "route"), field(r, "report"), reportId, i.getSource(), i.getConnectionId(), i.ruleList(),
                i.getDetectedAt(), i.getLastSeenAt(), i.getResolvedAt(), i.getDiagnosisNote(), evidence, i.getCreatedAt(),
                i.getUpdatedAt());
    }

    private static JsonNode field(JsonNode node, String name) {
        if (node == null) {
            return null;
        }
        JsonNode v = node.get(name);
        return v == null || v.isNull() ? null : v;
    }
}
