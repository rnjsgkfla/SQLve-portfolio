package com.dbdbdeep.domain.connection.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;

/** 접속 테스트 결과. 실패해도 200으로 내려주고 success=false, errorCode로 구분한다 */
@Schema(description = "접속 테스트 결과")
public record ConnectionTestResponse(
        @Schema(description = "접속 성공 여부") boolean success,
        @Schema(description = "실패 코드: AUTH_FAILED, DATABASE_NOT_FOUND, HOST_UNREACHABLE, TIMEOUT, SSL_FAILED, CONNECTION_FAILED. 성공이면 null")
        String errorCode,
        @Schema(description = "화면에 보여줄 안내 문구") String message,
        @Schema(description = "PostgreSQL 버전") String serverVersion,
        @Schema(description = "쓰기 권한이 없는 계정이면 true. false여도 등록은 가능(경고 표시)") Boolean readOnly,
        @Schema(description = "쓰기 가능하다고 본 이유 목록") List<String> writeReasons,
        @Schema(description = "pg_stat_statements 확장 설치 여부(모니터링에 필요)") Boolean pgStatStatements,
        @Schema(description = "걸린 시간(ms)") long elapsedMs,
        @Schema(description = "테스트 시각") OffsetDateTime testedAt
) {
}
