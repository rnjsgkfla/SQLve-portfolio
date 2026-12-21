package com.dbdbdeep.domain.schema.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

/** FK 1개. 컬럼과 참조 컬럼은 같은 순서 */
@Schema(description = "외래 키")
public record ForeignKeyInfo(
        @Schema(description = "FK 제약 이름") String name,
        @Schema(description = "이 테이블의 컬럼(순서대로)") List<String> columns,
        @Schema(description = "참조 테이블 스키마") String refSchema,
        @Schema(description = "참조 테이블") String refTable,
        @Schema(description = "참조 컬럼(columns와 같은 순서)") List<String> refColumns
) {
}
