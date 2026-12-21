package com.dbdbdeep.domain.ai.config;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/** AI 서버 연결 설정 */
@Validated
@ConfigurationProperties("ai")
public record AiProperties(
        /** stub: 고정 규칙 응답, http: AI 서버 호출 */
        @DefaultValue("stub") @NotNull Mode mode,
        /** AI 서버 주소(http 모드) */
        @DefaultValue("http://localhost:8000") @NotBlank String baseUrl,
        /** AI 서버 응답 대기 시간(http 모드) */
        @DefaultValue("30s") @NotNull Duration timeout,
        /** AI 서버 API 키. http 모드는 Authorization: Bearer, query-check 모드는 X-API-Key로 보낸다 */
        String apiKey,
        /** query-check 결과를 조회하는 간격 */
        @DefaultValue("2s") @NotNull Duration pollInterval,
        @DefaultValue @Valid ServiceProfileProperties serviceProfile
) {

    /** 연결 방식 */
    public enum Mode {
        STUB,
        HTTP,
        /** DBDP-Agent query-check 에이전트(POST /v1/query-checks, 결과 조회 폴링) */
        QUERY_CHECK;

        /** MCP 도구 세션을 발급해 에이전트에 넘기는 모드 */
        public boolean usesToolSession() {
            return this == HTTP || this == QUERY_CHECK;
        }
    }

    /** 판정 기준 기본값 */
    public record ServiceProfileProperties(
            /** 이 시간(ms)을 넘으면 SLA 초과 */
            @DefaultValue("1000") @Min(1) long slaMs
    ) {
    }
}
