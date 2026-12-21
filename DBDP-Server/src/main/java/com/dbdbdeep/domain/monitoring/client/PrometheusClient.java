package com.dbdbdeep.domain.monitoring.client;

import com.dbdbdeep.domain.monitoring.dto.ResourcePoint;
import com.dbdbdeep.domain.monitoring.exception.MonitoringUnavailableException;
import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.JsonNode;

/** Prometheus HTTP API(query_range) 호출. 브라우저는 Prometheus에 직접 접근하지 않는다 */
@Component
public class PrometheusClient {

    private final RestClient restClient;

    public PrometheusClient(TargetDbProperties properties) {
        String url = properties.metrics() == null ? null : properties.metrics().prometheusUrl();
        if (url == null || url.isBlank()) {
            this.restClient = null;
            return;
        }
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(3));
        factory.setReadTimeout(Duration.ofSeconds(10));
        this.restClient = RestClient.builder().baseUrl(url).requestFactory(factory).build();
    }

    /** Prometheus 주소가 설정되어 있는지 */
    public boolean configured() {
        return restClient != null;
    }

    /** 결과 시계열들을 시각별로 합치지 않고, 첫 시계열만 쓴다(쿼리가 모두 sum이라 1개) */
    public List<ResourcePoint> queryRange(String promql, Instant start, Instant end, Duration step) {
        if (restClient == null) {
            throw new MonitoringUnavailableException("Prometheus 주소(TARGET_DB_PROMETHEUS_URL)가 설정되지 않았습니다.");
        }
        JsonNode body;
        try {
            body = restClient.get()
                    .uri(b -> b.path("/api/v1/query_range")
                            // PromQL의 {}가 URI 템플릿 변수로 읽히지 않게 값으로 넘긴다
                            .queryParam("query", "{query}")
                            .queryParam("start", start.getEpochSecond())
                            .queryParam("end", end.getEpochSecond())
                            .queryParam("step", step.toSeconds() + "s")
                            .build(promql))
                    .retrieve()
                    .body(JsonNode.class);
        } catch (RestClientException e) {
            throw new MonitoringUnavailableException("Prometheus에 연결할 수 없습니다.");
        }
        if (body == null || !"success".equals(body.path("status").asString(""))) {
            throw new MonitoringUnavailableException("Prometheus 조회가 실패했습니다.");
        }
        JsonNode result = body.path("data").path("result");
        List<ResourcePoint> points = new ArrayList<>();
        if (result.isArray() && !result.isEmpty()) {
            for (JsonNode v : result.get(0).path("values")) {
                double value = Double.parseDouble(v.get(1).asString());
                if (Double.isFinite(value)) {
                    points.add(new ResourcePoint(Instant.ofEpochSecond((long) v.get(0).asDouble()), value));
                }
            }
        }
        return points;
    }
}
