package com.dbdbdeep.domain.connection.dto;

import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.entity.DbEnvironment;
import com.dbdbdeep.domain.connection.entity.SslMode;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.UUID;

/** 연결 정보. 비밀번호 필드는 없고 hasPassword만 있다 */
@Schema(description = "DB 연결")
public record ConnectionResponse(
        UUID id,
        String name,
        String host,
        int port,
        String database,
        String username,
        SslMode sslMode,
        @Schema(description = "DB 환경. PRODUCTION이면 실측하지 않음") DbEnvironment environment,
        String description,
        @Schema(description = "DB 식별자. 같은 물리 DB를 가리키는 연결끼리 같은 값. 없으면 null") String dbKey,
        @Schema(description = "비밀번호가 저장되어 있는지(값은 내려주지 않음)") boolean hasPassword,
        @Schema(description = "마지막 접속 테스트 결과. 접속 정보를 바꾸면 UNKNOWN") ConnectionStatus status,
        String serverVersion,
        OffsetDateTime lastTestedAt,
        OffsetDateTime createdAt,
        OffsetDateTime updatedAt
) {

    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    /** 엔티티 → 응답 */
    public static ConnectionResponse from(DbConnection c) {
        return new ConnectionResponse(c.getId(), c.getName(), c.getHost(), c.getPort(), c.getDatabaseName(),
                c.getUsername(), c.getSslMode(), c.getEnvironment(), c.getDescription(), c.getDbKey(), c.passwordCipher() != null, c.getStatus(),
                c.getServerVersion(), seoul(c.getLastTestedAt()), seoul(c.getCreatedAt()), seoul(c.getUpdatedAt()));
    }

    private static OffsetDateTime seoul(Instant instant) {
        return instant == null ? null : OffsetDateTime.ofInstant(instant, SEOUL);
    }
}
