package com.dbdbdeep.domain.ai.dto;

import com.dbdbdeep.domain.toolsession.dto.ToolSessionCreatedResponse;
import java.time.Instant;
import java.util.List;

/**
 * 에이전트가 MCP 도구 서버에 붙을 때 쓰는 도구 세션. 대상 DB 접속 정보는 없다(MCP 도구 서버가 introspect로 받는다).
 * token은 Bearer로 MCP에 보낸다.
 */
public record AiToolSession(
        String sessionId,
        String token,
        String mcpUrl,
        Instant expiresAt,
        String purpose,
        /** 좁힌 도구. null이면 목적별 기본 */
        List<String> tools,
        int maxCalls,
        Target target
) {
    /** 에이전트에 알려 줄 대상 정보 */
    public record Target(String targetId, String environment, boolean allowExplainAnalyze) {
    }

    /** 발급 결과에서 만든다 */
    public static AiToolSession from(ToolSessionCreatedResponse created) {
        var t = created.target();
        return new AiToolSession(created.sessionId(), created.token(), created.mcpUrl(), created.expiresAt(),
                created.purpose(), created.tools(), created.maxCalls(),
                new Target(t.targetId(), t.environment(), t.allowExplainAnalyze()));
    }

    /** 로그에 실수로 찍혀도 토큰이 나가지 않게 한다 */
    @Override
    public String toString() {
        return "AiToolSession[sessionId=%s, mcpUrl=%s, purpose=%s, target=%s]"
                .formatted(sessionId, mcpUrl, purpose, target);
    }
}
