package com.dbdbdeep.domain.schema.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

/** 인덱스 1개 */
@Schema(description = "인덱스")
public record IndexInfo(
        @Schema(description = "인덱스 이름") String name,
        @Schema(description = "키 컬럼(순서대로). 표현식 인덱스는 식 그대로") List<String> columns,
        @Schema(description = "UNIQUE 인덱스") boolean unique,
        @Schema(description = "PK 인덱스") boolean primary,
        @Schema(description = "인덱스 방식(btree, hash, gin 등)") String method,
        @Schema(description = "부분 인덱스 조건. 없으면 null") String predicate,
        @Schema(description = "CREATE INDEX 문") String definition,
        @Schema(description = "인덱스 크기(byte)") Long sizeBytes,
        @Schema(description = "통계 초기화 이후 인덱스 사용 횟수(idx_scan). 0이면 안 쓰는 인덱스 후보") Long scans
) {
}
