package com.dbdbdeep.domain.toolsession.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.Instant;
import java.util.List;

/**
 * 토큰 확인 결과(MCP 도구 서버 전용). active=false면 나머지 필드는 없다.
 * 모르는 토큰, 만료, 종료를 구분하지 않는다(토큰을 추측하는 쪽에 단서를 주지 않기 위해).
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record IntrospectResponse(
        boolean active,
        String sessionId,
        String purpose,
        List<String> tools,
        Instant expiresAt,
        Integer maxCalls,
        CheckSpec check,
        TargetConnection target
) {
    /** 쓸 수 없는 토큰 */
    public static IntrospectResponse inactive() {
        return new IntrospectResponse(false, null, null, null, null, null, null, null);
    }
}
