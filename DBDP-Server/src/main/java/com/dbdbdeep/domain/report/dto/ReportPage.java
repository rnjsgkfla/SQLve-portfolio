package com.dbdbdeep.domain.report.dto;

import java.util.List;

/** 보고서 목록 페이지 */
public record ReportPage(List<ReportSummary> items, int page, int size, long totalElements) {
}
