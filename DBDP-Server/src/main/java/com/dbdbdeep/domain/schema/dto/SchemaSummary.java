package com.dbdbdeep.domain.schema.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;

/** AI 진단 요청에 넣는 스키마 요약: 최신 스냅샷에서 쿼리가 쓰는 테이블만 */
@Schema(description = "쿼리가 쓰는 테이블의 구조·통계")
public record SchemaSummary(
        @Schema(description = "스냅샷 버전") int snapshotVersion,
        @Schema(description = "수집 시각. 오래됐으면 실제와 다를 수 있음") OffsetDateTime collectedAt,
        @Schema(description = "실행계획에 나온 테이블 중 스냅샷에 있는 것") List<TableInfo> tables,
        @Schema(description = "실행계획에 나왔지만 스냅샷에 없는 테이블(수집 뒤 새로 생김 등)") List<String> missingTables
) {
}
