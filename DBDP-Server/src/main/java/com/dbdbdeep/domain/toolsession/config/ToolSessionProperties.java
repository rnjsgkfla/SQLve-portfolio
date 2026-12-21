package com.dbdbdeep.domain.toolsession.config;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/** MCP 도구 세션 설정 */
@Validated
@ConfigurationProperties("tool-session")
public record ToolSessionProperties(
        /** MCP 도구 서버가 introspect에 쓰는 키. 비어 있으면 introspect는 503 */
        @DefaultValue("") String serviceKey,
        /**
         * 세션 발급·조회·종료 HTTP API 키. 운영에서는 비워 둔다(503): 세션은 백엔드 파이프라인이 ToolSessionService로 직접 발급한다.
         * 로컬에서 MCP 연결을 손으로 확인할 때만 넣는다. service-key와 같은 값이면 앱이 뜨지 않는다.
         */
        @DefaultValue("") String manageKey,
        /** 에이전트에 넘기는 MCP 도구 서버 주소 */
        @DefaultValue("http://localhost:8000/mcp") @NotBlank String mcpUrl,
        /** 세션 기본 유효 시간 */
        @DefaultValue("15m") @NotNull Duration defaultTtl,
        /** 세션 최대 유효 시간 */
        @DefaultValue("1h") @NotNull Duration maxTtl,
        /** 세션당 기본 도구 호출 상한 */
        @DefaultValue("60") @Min(1) int defaultMaxCalls,
        /** 세션당 최대 도구 호출 상한 */
        @DefaultValue("200") @Min(1) int maxMaxCalls
) {
    /** MCP 키로 세션을 만들 수 없도록 두 키가 같으면 거부한다 */
    public ToolSessionProperties {
        if (serviceKey != null && !serviceKey.isEmpty() && serviceKey.equals(manageKey)) {
            throw new IllegalStateException("tool-session.manage-key는 service-key와 달라야 합니다");
        }
    }
}
