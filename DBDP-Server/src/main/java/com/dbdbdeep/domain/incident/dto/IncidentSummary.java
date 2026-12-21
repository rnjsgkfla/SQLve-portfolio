package com.dbdbdeep.domain.incident.dto;

import com.dbdbdeep.domain.incident.entity.Incident;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.UUID;

/** 운영 진단 목록 한 줄 */
public record IncidentSummary(UUID incidentId, String symptom, String status, String requestedBy, Instant createdAt,
                              @Schema(description = "USER · AUTO") String source,
                              @Schema(description = "자동 장애 심각도(warning · critical). USER는 입력값") String severity,
                              @Schema(description = "자동 장애 회복 시각. 진행 중이면 null") Instant resolvedAt) {

    public static IncidentSummary from(Incident i) {
        String s = i.getSymptom();
        return new IncidentSummary(i.getId(), s.length() > 100 ? s.substring(0, 100) + "…" : s,
                i.getStatus().name(), i.getRequestedBy(), i.getCreatedAt(), i.getSource(), i.getSeverity(),
                i.getResolvedAt());
    }
}
