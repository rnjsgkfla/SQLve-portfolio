package com.dbdbdeep.domain.toolsession.dto;

import java.time.Instant;
import java.util.List;

/**
 * 도구 세션 발급 결과. token과 mcpUrl을 에이전트 요청에 넣는다. 에이전트는 대상 DB 접속 정보를 받지 않는다.
 */
public record ToolSessionCreatedResponse(
        String sessionId,
        /** 불투명 Bearer 토큰. 이 응답에서만 한 번 나간다 */
        String token,
        String mcpUrl,
        Instant expiresAt,
        String purpose,
        /** 요청에서 좁힌 도구. 없으면 null(목적별 기본) */
        List<String> tools,
        int maxCalls,
        Target target
) {
    /** 에이전트에 알려 줄 대상 정보(접속 정보 없음) */
    public record Target(String targetId, String environment, boolean allowExplainAnalyze) {
    }
}
