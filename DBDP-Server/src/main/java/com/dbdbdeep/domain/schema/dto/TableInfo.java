package com.dbdbdeep.domain.schema.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;
import lombok.Builder;

/** 테이블 1개의 구조와 통계. 원본에 없는 값은 null */
@Builder
@Schema(description = "테이블 구조와 통계")
public record TableInfo(
        @Schema(description = "스키마") String schema,
        @Schema(description = "테이블 이름") String name,
        @Schema(description = "테이블 설명(COMMENT)") String comment,
        @Schema(description = "예상 행 수(pg_class.reltuples). 한 번도 ANALYZE하지 않았으면 null") Long rowEstimate,
        @Schema(description = "실제 살아 있는 행 수 추정(pg_stat_user_tables.n_live_tup)") Long liveRows,
        @Schema(description = "정리되지 않은 삭제 행 수(n_dead_tup)") Long deadRows,
        @Schema(description = "테이블만의 크기(byte)") Long tableBytes,
        @Schema(description = "인덱스·TOAST 포함 전체 크기(byte)") Long totalBytes,
        @Schema(description = "마지막 ANALYZE 시각(수동·자동 중 최근, pg_stat_user_tables). 통계 카운터가 초기화되면(비정상 종료, pg_stat_reset) null일 수 있어 컬럼 통계 유무는 columns[].stats로 판단") OffsetDateTime lastAnalyzedAt,
        @Schema(description = "PK 컬럼(순서대로). 없으면 빈 목록") List<String> primaryKey,
        @Schema(description = "컬럼 목록(순서대로)") List<ColumnInfo> columns,
        @Schema(description = "FK 목록") List<ForeignKeyInfo> foreignKeys,
        @Schema(description = "UNIQUE 제약 컬럼 묶음") List<List<String>> uniqueKeys,
        @Schema(description = "수집된 테이블 제약 정의. 이전 수집본은 null") List<String> constraintDefinitions,
        @Schema(description = "인덱스 목록") List<IndexInfo> indexes
) {
}
