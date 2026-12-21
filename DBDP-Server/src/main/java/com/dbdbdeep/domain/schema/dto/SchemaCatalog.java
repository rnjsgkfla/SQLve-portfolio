package com.dbdbdeep.domain.schema.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

/** 대상 DB에서 수집한 스키마 전체. 읽기 권한이 있는 사용자 테이블만 담는다 */
@Schema(description = "대상 DB 스키마·통계 수집 결과")
public record SchemaCatalog(
        @Schema(description = "대상 DB 서버 버전(예: 18.1)") String serverVersion,
        @Schema(description = "테이블 목록(스키마, 이름 순)") List<TableInfo> tables
) {

    /** 스키마.이름 또는 이름으로 테이블 찾기 */
    public java.util.Optional<TableInfo> find(String schema, String name) {
        return tables.stream()
                .filter(t -> t.name().equals(name) && (schema == null || t.schema().equals(schema)))
                .findFirst();
    }
}
