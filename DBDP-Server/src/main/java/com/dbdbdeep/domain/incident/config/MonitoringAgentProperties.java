package com.dbdbdeep.domain.incident.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Monitoring Agent(DBDP-Agent monitoring_agent) 접속 설정. baseUrl이 비면 운영 진단 API는 503.
 *
 * @param timeout      진단 한 건 최대 대기(보통 1분, 길면 몇 분). 도구 세션 유효 시간(15분)보다 짧게
 * @param pollInterval 결과 조회 간격
 */
@ConfigurationProperties("monitoring-agent")
public record MonitoringAgentProperties(String baseUrl, String apiKey,
                                        @DefaultValue("600s") Duration timeout,
                                        @DefaultValue("3s") Duration pollInterval) {

    public boolean enabled() {
        return baseUrl != null && !baseUrl.isBlank();
    }
}
