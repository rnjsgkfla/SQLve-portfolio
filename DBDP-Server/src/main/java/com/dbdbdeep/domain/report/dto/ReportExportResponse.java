package com.dbdbdeep.domain.report.dto;

import java.util.UUID;

/** 내보낸 보고서 */
public record ReportExportResponse(UUID reportId, String displayNo) {
}
