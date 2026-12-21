package com.dbdbdeep.domain.querycatalog.dto;

import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "$n 자리 하나(#199). 입력 칸을 만들고 추천 값을 미리 채우는 데 쓴다")
public record QueryParameterView(
        @Schema(description = "자리 번호($1이면 1)") int index,
        @Schema(description = "COLUMN(열과 비교) · LIMIT · OFFSET · UNKNOWN(함수·식 등 열을 모름)") String kind,
        @Schema(description = "비교하는 열의 테이블(schema.table 또는 table). 모르면 null", nullable = true) String table,
        @Schema(description = "비교하는 열. 모르면 null", nullable = true) String column,
        @Schema(description = "열의 형(예: bigint, text, timestamp with time zone). 모르면 null", nullable = true) String type,
        @Schema(description = "추천 값(따옴표 없는 원래 값). 자주 나오는 값 → 분포 중간값 → 스테이징 테이블 1건. "
                + "못 찾았거나 화면 가리기가 켜져 있으면 null", nullable = true) String suggested,
        @Schema(description = "SQL에 그대로 넣을 표기. 숫자·참거짓은 그대로, 그 밖에는 작은따옴표로 감쌈", nullable = true) String literal) {
}
