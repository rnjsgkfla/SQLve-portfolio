package com.dbdbdeep.domain.history.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import java.time.Instant;

/** 이력 조회 요청(#159). 범위는 토큰의 도구 세션이 정한다(대상 연결, 점검 SQL, 이 세션의 이력 결과에 나온 queryId) */
@Schema(description = "이력 조회 요청. 대상 DB와 점검 SQL은 토큰의 도구 세션으로 정한다")
public record HistoryRequest(
        @Schema(description = "도구 세션 토큰(MCP가 받은 Bearer 토큰 그대로)") @NotBlank String token,
        @Schema(description = "테이블 기준 조회에서 볼 테이블(점검 SQL이 쓰는 테이블 중 하나). 없으면 전부")
        String table,
        @Schema(description = "쿼리 기준 조회에서 볼 queryId(#164). 이 세션의 이력 결과(점검 SQL·테이블 기준)에 나온 것만. 없으면 점검 SQL")
        Long queryId,
        @Schema(description = "구간 시작(UTC). 없으면 끝에서 24시간 전. 최대 7일 전까지") Instant from,
        @Schema(description = "구간 끝(UTC). 없으면 지금") Instant to
) {
}
