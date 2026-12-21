package com.dbdbdeep.domain.schema.dto;

import io.swagger.v3.oas.annotations.media.Schema;

/** 컬럼 1개 */
@Schema(description = "컬럼")
public record ColumnInfo(
        @Schema(description = "테이블 안 순서(1부터)") int position,
        @Schema(description = "컬럼 이름") String name,
        @Schema(description = "타입(예: integer, numeric(7,2), character(16))") String type,
        @Schema(description = "NULL 허용") boolean nullable,
        @Schema(description = "기본값 식. 없으면 null") String defaultValue,
        @Schema(description = "컬럼 통계(pg_stats). ANALYZE 전이면 null") ColumnStats stats
) {
}
