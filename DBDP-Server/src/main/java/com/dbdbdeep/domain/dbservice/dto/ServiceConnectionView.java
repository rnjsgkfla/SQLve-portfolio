package com.dbdbdeep.domain.dbservice.dto;

import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import java.util.UUID;

/** 서비스 카드의 연결 하나(스테이징 또는 운영). 접속 정보(host·username)는 담지 않는다 */
@Schema(description = "서비스의 연결 상태")
public record ServiceConnectionView(
        UUID connectionId,
        @Schema(description = "데이터베이스 이름") String database,
        @Schema(description = "마지막 접속 테스트 결과. OK면 '연결됨'") ConnectionStatus status,
        @Schema(description = "엔진 주 버전. 접속 테스트 전이면 null", nullable = true) String engineVersion) {
}
