package com.dbdbdeep.domain.schema.dto;

import io.swagger.v3.oas.annotations.media.Schema;

/** pg_stats 중 판단에 쓰는 값만. 최빈값·히스토그램 배열은 크기 때문에 제외 */
@Schema(description = "컬럼 통계(pg_stats)")
public record ColumnStats(
        @Schema(description = "NULL 비율(0~1)") Double nullFrac,
        @Schema(description = "고유값 수. 양수는 개수, 음수는 행 수 대비 비율(-1이면 모두 고유)") Double nDistinct,
        @Schema(description = "물리 저장 순서와 값 순서의 상관도(-1~1). 1에 가까울수록 범위 조회에 유리") Double correlation,
        @Schema(description = "평균 값 크기(byte)") Integer avgWidth
) {
}
