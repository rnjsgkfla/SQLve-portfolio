package com.dbdbdeep.domain.incident.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** 운영 진단 요청: 사용자가 겪은 증상과(선택) 의심 SQL */
public record IncidentCreateRequest(
        @Schema(description = "증상 설명")
        @NotBlank @Size(max = 4000) String symptom,
        @Schema(description = "원인으로 의심하는 SQL(선택)") @Size(max = 100000) String sql,
        @Schema(description = "심각도(선택, 자유 문자열)") @Size(max = 20) String severity,
        @Schema(description = "진단할 등록 연결(선택). 없으면 기본 대상 DB. 없는 연결은 404 CONNECTION_NOT_FOUND",
                nullable = true) java.util.UUID connectionId) {

    public IncidentCreateRequest(String symptom, String sql, String severity) {
        this(symptom, sql, severity, null);
    }
}
