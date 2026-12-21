package com.dbdbdeep.domain.report.dto;

import com.dbdbdeep.domain.report.entity.ReportStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.UUID;

/** 보고서 목록 한 줄(R4) */
public record ReportListItem(
        UUID reportId,
        String displayNo,
        String title,
        ReportStatus status,
        @Schema(description = "진입 경로(report.entry.type). query_check면 개발자 SQL 점검") String entryType,
        @Schema(description = "보고서 종류(#160). REWRITE: 재작성 후보가 있음, DIAGNOSIS: 그 밖") ReportKind reportKind,
        ReportPerson requester,
        @Schema(description = "마지막으로 결정한 DBA. 결정 전이면 null", nullable = true) ReportPerson decidedBy,
        @Schema(description = "보고서로 내보낸 시각") OffsetDateTime createdAt,
        @Schema(nullable = true) OffsetDateTime requestedAt,
        OffsetDateTime updatedAt,
        @Schema(description = "report.rewrite.candidate != null") boolean hasCandidate,
        @Schema(description = "report.approval_target.verified") boolean verified,
        @Schema(description = "report.rewrite.candidate.case_id", nullable = true) String caseId,
        @Schema(description = "report.performance.original_ms", nullable = true) Double originalMs,
        @Schema(description = "report.performance.candidate_ms", nullable = true) Double candidateMs,
        @Schema(description = "검증을 통과한 개선 후보 수(#260, 상세 candidates[]의 길이)") int candidateCount) {
}
