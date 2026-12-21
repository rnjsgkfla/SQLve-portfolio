package com.dbdbdeep.global.health;

import io.swagger.v3.oas.annotations.media.Schema;
import com.fasterxml.jackson.annotation.JsonIgnore;

/** {@code GET /api/health} 응답. 오류 내용과 접속 정보는 담지 않는다. */
public record HealthResponse(
        @Schema(description = "전체 상태. 두 DB가 모두 UP이면 UP") HealthStatus status,
        @Schema(description = "앱 DB 연결 상태") HealthStatus appDb,
        @Schema(description = "대상 DB 연결 상태") HealthStatus targetDb) {

    public static HealthResponse of(HealthStatus appDb, HealthStatus targetDb) {
        HealthStatus overall = appDb == HealthStatus.UP && targetDb == HealthStatus.UP
                ? HealthStatus.UP
                : HealthStatus.DOWN;
        return new HealthResponse(overall, appDb, targetDb);
    }

    @JsonIgnore
    public boolean isUp() {
        return status == HealthStatus.UP;
    }
}
