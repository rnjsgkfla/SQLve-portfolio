package com.dbdbdeep.domain.report.dto;

import com.dbdbdeep.domain.report.entity.ReportStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.UUID;

/** 보고서 상세의 화면 정보(제목 줄) */
public record ReportMeta(
        UUID reportId,
        @Schema(description = "내보내기 전이면 null", nullable = true) String displayNo,
        int reportVersion,
        @Schema(description = "보고서 제목. 보고서로 내보낼 때 입력한 제목, 없으면 분석 SQL 창에서 입력한 제목(#163)", nullable = true) String title,
        @Schema(description = "내보내기 전(자동 생성만 된 보고서)이면 null", nullable = true) ReportStatus status,
        @Schema(description = "report.entry.type") String entryType,
        @Schema(description = "보고서 종류(#160). REWRITE: 재작성 후보가 있음(재작성 보고서 UI), DIAGNOSIS: 그 밖(진단 보고서 UI). "
                + "장애 보고서인지는 entryType=incident로 구분") ReportKind reportKind,
        @Schema(nullable = true) ReportPerson requester,
        @Schema(description = "보고서로 내보낸 시각. 내보내기 전이면 보고서 생성 시각") OffsetDateTime createdAt,
        @Schema(nullable = true) OffsetDateTime requestedAt,
        OffsetDateTime updatedAt,
        @Schema(nullable = true) String requestMemo,
        Target target,
        @Schema(nullable = true) UUID analysisId,
        @Schema(description = "보고서 SQL의 상수를 가렸는지(화면 가리기를 켰을 때 sqlRef로 만든 분석이거나 본인 분석이 아님. 기본 꺼짐이라 false, #135)") boolean sqlMasked) {

    /** 대상 DB. 등록한 연결이 없으면(기본 대상 DB) connectionId가 null */
    public record Target(@Schema(nullable = true) UUID connectionId, String name,
                         @Schema(description = "주 버전", nullable = true) String serverVersion, String environment) {
    }
}
