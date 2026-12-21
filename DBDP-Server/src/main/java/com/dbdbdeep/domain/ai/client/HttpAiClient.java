package com.dbdbdeep.domain.ai.client;

import com.dbdbdeep.domain.ai.config.AiProperties;
import com.dbdbdeep.domain.ai.dto.AiDiagnoseRequest;
import com.dbdbdeep.domain.ai.dto.AiDiagnosis;
import com.dbdbdeep.domain.ai.dto.AiVerification;
import com.dbdbdeep.domain.ai.dto.AiVerifyRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/**
 * AI 서버(FastAPI) 호출. 형식은 docs/ai-contract.md.
 * 진단 요청에는 MCP 도구 세션(token, mcpUrl)이 들어갈 수 있다. 개선안 검증은 아직 형식이 없어 호출하지 않는다.
 */
@Component
@ConditionalOnProperty(name = "ai.mode", havingValue = "http")
public class HttpAiClient implements AiClient {

    private final RestClient restClient;

    /** base-url과 timeout으로 RestClient 구성 */
    public HttpAiClient(AiProperties properties) {
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(properties.timeout());
        factory.setReadTimeout(properties.timeout());
        RestClient.Builder builder = RestClient.builder()
                .baseUrl(properties.baseUrl())
                .requestFactory(factory);
        if (properties.apiKey() != null && !properties.apiKey().isBlank()) {
            builder.defaultHeader(HttpHeaders.AUTHORIZATION, "Bearer " + properties.apiKey());
        }
        this.restClient = builder.build();
    }

    /** POST /diagnose. 응답이 비면 진단 실패로 본다 */
    @Override
    public AiDiagnosis diagnose(AiDiagnoseRequest request) {
        AiDiagnosis diagnosis = restClient.post()
                .uri("/diagnose")
                .contentType(MediaType.APPLICATION_JSON)
                .body(request)
                .retrieve()
                .body(AiDiagnosis.class);
        if (diagnosis == null || diagnosis.verdict() == null) {
            throw new IllegalStateException("AI 서버가 판정 없이 응답했습니다");
        }
        return diagnosis.signals() == null
                ? new AiDiagnosis(diagnosis.verdict(), diagnosis.reason(), List.of())
                : diagnosis;
    }

    /** 검증 형식이 정해지면 POST /verify 로 구현(파이프라인은 지금 검증 단계를 건너뜀) */
    @Override
    public AiVerification verify(AiVerifyRequest request) {
        throw new UnsupportedOperationException("AI 서버 연동은 1-B에서 구현합니다");
    }

    /** 테스트용: 구성된 RestClient */
    RestClient restClient() {
        return restClient;
    }
}
