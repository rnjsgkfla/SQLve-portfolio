package com.dbdbdeep.domain.toolsession.dto;

import java.time.Instant;
import java.util.UUID;

/** 도구 세션 상태(토큰·접속 정보 없음) */
public record ToolSessionView(
        String sessionId,
        String purpose,
        String targetId,
        UUID analysisId,
        Instant createdAt,
        Instant expiresAt,
        int maxCalls,
        /** active | expired | closed */
        String state
) {
}
