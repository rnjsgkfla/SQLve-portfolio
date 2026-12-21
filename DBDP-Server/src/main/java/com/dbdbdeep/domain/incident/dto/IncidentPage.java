package com.dbdbdeep.domain.incident.dto;

import java.util.List;

public record IncidentPage(List<IncidentSummary> items, int page, int size, long totalElements) {
}
