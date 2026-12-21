package com.dbdbdeep.domain.schema.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;

/** 스냅샷 요약(테이블 목록). 컬럼·인덱스 상세는 테이블 상세 API로 */
@Schema(description = "스키마 스냅샷 요약")
public record SchemaSnapshotResponse(
        @Schema(description = "스냅샷 버전. 수집할 때마다 1씩 증가") int version,
        @Schema(description = "수집 시각") OffsetDateTime collectedAt,
        @Schema(description = "대상 DB PostgreSQL 버전") String serverVersion,
        @Schema(description = "수집한 테이블 수") int tableCount,
        @Schema(description = "테이블 목록(스키마·이름 순)") List<TableSummary> tables
) {

    /** 테이블 목록 한 줄 */
    @Schema(description = "테이블 요약")
    public record TableSummary(
            @Schema(description = "스키마") String schema,
            @Schema(description = "테이블 이름") String name,
            @Schema(description = "테이블 설명(COMMENT)") String comment,
            @Schema(description = "예상 행 수. ANALYZE 전이면 null") Long rowEstimate,
            @Schema(description = "인덱스·TOAST 포함 전체 크기(byte)") Long totalBytes,
            @Schema(description = "컬럼 수") int columnCount,
            @Schema(description = "인덱스 수") int indexCount,
            @Schema(description = "FK 수") int foreignKeyCount,
            @Schema(description = "PK 있음") boolean hasPrimaryKey,
            @Schema(description = "마지막 ANALYZE 시각. 통계 카운터가 초기화되면 null일 수 있음") OffsetDateTime lastAnalyzedAt
    ) {

        /** 상세에서 요약 생성 */
        public static TableSummary from(TableInfo t) {
            return new TableSummary(t.schema(), t.name(), t.comment(), t.rowEstimate(), t.totalBytes(),
                    t.columns().size(), t.indexes().size(), t.foreignKeys().size(), !t.primaryKey().isEmpty(),
                    t.lastAnalyzedAt());
        }
    }
}
