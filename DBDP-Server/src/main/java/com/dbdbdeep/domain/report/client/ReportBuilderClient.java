package com.dbdbdeep.domain.report.client;

import com.dbdbdeep.domain.report.config.ReportProperties;
import com.dbdbdeep.domain.report.dto.ReportBuildRequest;
import com.dbdbdeep.domain.report.exception.ReportBuildException;
import java.time.Duration;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.JsonNode;

/** 공통 Report Builder 호출. 상태를 저장하지 않는 변환 API라 같은 요청은 같은 보고서를 돌려준다 */
@Component
public class ReportBuilderClient {

    private final RestClient restClient;

    public ReportBuilderClient(ReportProperties properties) {
        if (!properties.enabled()) {
            this.restClient = null;
            return;
        }
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(3));
        factory.setReadTimeout(properties.timeout());
        RestClient.Builder builder = RestClient.builder().baseUrl(properties.baseUrl()).requestFactory(factory);
        if (properties.apiKey() != null && !properties.apiKey().isBlank()) {
            builder.defaultHeader("X-API-Key", properties.apiKey());
        }
        this.restClient = builder.build();
    }

    public boolean enabled() {
        return restClient != null;
    }

    /** 401·422·5xx와 연결 실패는 ReportBuildException. 422 detail은 위치·고정 문구만 있어 그대로 남긴다 */
    public JsonNode build(ReportBuildRequest request) {
        if (restClient == null) {
            throw new ReportBuildException("보고서 서버 주소(REPORT_BASE_URL)가 설정되지 않았습니다.");
        }
        try {
            JsonNode body = restClient.post()
                    .uri("/v1/reports/build")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(request)
                    .retrieve()
                    .onStatus(HttpStatusCode::isError, (req, res) -> {
                        String detail = new String(res.getBody().readAllBytes());
                        throw new ReportBuildException("보고서 서버가 거절했습니다(HTTP %d): %s"
                                .formatted(res.getStatusCode().value(), abbreviate(detail)));
                    })
                    .body(JsonNode.class);
            if (body == null || !body.isObject()) {
                throw new ReportBuildException("보고서 서버 응답이 비어 있습니다.");
            }
            return body;
        } catch (RestClientException e) {
            throw new ReportBuildException("보고서 서버에 연결할 수 없습니다.");
        }
    }

    private static String abbreviate(String s) {
        return s.length() > 500 ? s.substring(0, 500) + "…" : s;
    }
}
