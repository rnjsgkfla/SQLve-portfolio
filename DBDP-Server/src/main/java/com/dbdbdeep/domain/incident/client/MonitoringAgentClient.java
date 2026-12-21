package com.dbdbdeep.domain.incident.client;

import com.dbdbdeep.domain.incident.config.MonitoringAgentProperties;
import com.dbdbdeep.domain.incident.exception.MonitoringAgentException;
import java.time.Duration;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.JsonNode;

/** Monitoring Agent HTTP API (DBDP-Agent docs/api-spec.md 3절). 인증은 X-API-Key */
@Slf4j
@Component
public class MonitoringAgentClient {

    private final RestClient restClient;

    public MonitoringAgentClient(MonitoringAgentProperties properties) {
        if (!properties.enabled()) {
            this.restClient = null;
            return;
        }
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(5));
        factory.setReadTimeout(Duration.ofSeconds(30));
        RestClient.Builder builder = RestClient.builder().baseUrl(properties.baseUrl()).requestFactory(factory);
        if (properties.apiKey() != null && !properties.apiKey().isBlank()) {
            builder.defaultHeader("X-API-Key", properties.apiKey());
        }
        this.restClient = builder.build();
    }

    public boolean enabled() {
        return restClient != null;
    }

    /** POST /v1/diagnoses → 202 {id, status}. 409 target_busy는 INCIDENT_TARGET_BUSY */
    public JsonNode submit(Map<String, Object> body) {
        require();
        try {
            JsonNode created = restClient.post().uri("/v1/diagnoses")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(body)
                    .retrieve()
                    .onStatus(s -> s.value() == 409, (req, res) -> {
                        throw MonitoringAgentException.busy();
                    })
                    .onStatus(HttpStatusCode::isError, (req, res) -> {
                        throw MonitoringAgentException.unavailable(
                                "Monitoring Agent가 요청을 거절했습니다(HTTP %d)".formatted(res.getStatusCode().value()));
                    })
                    .body(JsonNode.class);
            if (created == null || !created.path("id").isString()) {
                throw MonitoringAgentException.unavailable("Monitoring Agent가 진단 id 없이 응답했습니다.");
            }
            return created;
        } catch (RestClientException e) {
            throw MonitoringAgentException.unavailable("Monitoring Agent에 연결할 수 없습니다.");
        }
    }

    /** GET /v1/diagnoses/{id}. 실패는 RestClientException 그대로(호출자가 재시도) */
    public JsonNode get(String id) {
        require();
        return restClient.get().uri("/v1/diagnoses/{id}", id).retrieve().body(JsonNode.class);
    }

    /** POST /v1/diagnoses/{id}/cancel. 이미 끝났으면(409) 무시 */
    public void cancel(String id) {
        require();
        try {
            restClient.post().uri("/v1/diagnoses/{id}/cancel", id).retrieve().toBodilessEntity();
        } catch (RestClientException e) {
            log.warn("Monitoring Agent 취소 요청 실패: id={}", id, e);
        }
    }

    private void require() {
        if (restClient == null) {
            throw MonitoringAgentException.unavailable("Monitoring Agent 주소(MONITORING_AGENT_BASE_URL)가 설정되지 않았습니다.");
        }
    }
}
