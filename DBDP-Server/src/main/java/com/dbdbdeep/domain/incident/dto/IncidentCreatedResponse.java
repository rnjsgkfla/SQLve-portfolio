package com.dbdbdeep.domain.incident.dto;

import java.util.UUID;

/** 접수 결과. 진단은 보통 1분, 길면 몇 분 걸린다 */
public record IncidentCreatedResponse(UUID incidentId, String status) {
}
