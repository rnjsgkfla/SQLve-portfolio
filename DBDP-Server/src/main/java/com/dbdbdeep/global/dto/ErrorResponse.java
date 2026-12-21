package com.dbdbdeep.global.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.OffsetDateTime;
import java.time.ZoneId;

/**
 * 공통 오류 응답.
 *
 * @param detail 오류별 추가 정보(예: SQL 오류 위치·제안). 없으면 응답에서 빠진다.
 */
public record ErrorResponse(
        @Schema(description = "오류 코드(예: SQL_EXECUTION_FAILED)") String code,
        @Schema(description = "화면에 보여줄 메시지") String message,
        @Schema(description = "오류 시각") OffsetDateTime at,
        @Schema(description = "오류별 추가 정보. SQL 오류면 SqlErrorDetail(sqlState, position, line, column, hint). 없으면 응답에서 빠짐")
        @JsonInclude(JsonInclude.Include.NON_NULL) Object detail) {

    private static final ZoneId API_ZONE = ZoneId.of("Asia/Seoul");

    /** 코드와 메시지만 있는 오류 응답 */
    public static ErrorResponse of(String code, String message) {
        return of(code, message, null);
    }

    /** 추가 정보가 있는 오류 응답 */
    public static ErrorResponse of(String code, String message, Object detail) {
        return new ErrorResponse(code, message, OffsetDateTime.now(API_ZONE), detail);
    }
}
