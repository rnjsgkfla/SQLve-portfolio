package com.dbdbdeep.domain.report.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * 공통 Report Builder(DBDP-Agent reporting) 접속 설정. baseUrl이 비면 보고서 단계를 건너뛴다.
 *
 * @param baseUrl 예: http://report-builder:8003
 * @param apiKey  X-API-Key (클러스터는 agent-secrets/AGENT_API_KEY)
 * @param timeout 요청 시간 제한. Builder는 LLM·DB 호출 없이 변환만 해서 짧게 둔다
 */
@ConfigurationProperties("report")
public record ReportProperties(String baseUrl, String apiKey, @DefaultValue("10s") Duration timeout) {

    public boolean enabled() {
        return baseUrl != null && !baseUrl.isBlank();
    }
}
