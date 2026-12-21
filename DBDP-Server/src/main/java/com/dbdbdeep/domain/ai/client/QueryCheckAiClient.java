package com.dbdbdeep.domain.ai.client;

import com.dbdbdeep.domain.ai.config.AiProperties;
import com.dbdbdeep.domain.ai.dto.AiDiagnoseRequest;
import com.dbdbdeep.domain.ai.dto.AiDiagnosis;
import com.dbdbdeep.domain.ai.dto.AiSignal;
import com.dbdbdeep.domain.ai.dto.AiToolSession;
import com.dbdbdeep.domain.ai.dto.AiVerification;
import com.dbdbdeep.domain.ai.dto.AiVerifyRequest;
import com.dbdbdeep.domain.ai.dto.Verdict;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.JsonNode;

/**
 * DBDP-Agent query-check 에이전트 호출(형식: DBDP-Agent docs/query-check.md).
 * POST /v1/query-checks로 접수 → GET /v1/query-checks/{id}를 poll-interval마다 조회 → 끝나면 dba_report를 판정으로 바꾼다.
 * timeout 안에 끝나지 않으면 취소를 보내고 실패로 본다. 사용자가 분석을 취소하면 에이전트에도 취소를 보내고 AiCancelledException.
 * 접수 id·상태·응답 원문은 AiJobTracker로 남긴다. 접수(POST)는 중복 작업이 생기지 않게 재시도하지 않고,
 * 조회(GET)는 일시 오류를 연속 MAX_POLL_ERRORS번까지 참는다.
 *
 * <p>에이전트는 대상 DB 접속 정보 없이 요청의 tool_session(MCP)으로만 조회하므로 도구 세션이 없으면 호출하지 않는다.
 * 세션의 점검 SQL·목표 시간(CheckSpec)과 요청 값이 같아야 MCP가 받아 준다.
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "ai.mode", havingValue = "query-check")
public class QueryCheckAiClient implements AiClient {

    /** 의도를 입력하지 않았을 때 보내는 문구(에이전트는 intent가 필수) */
    static final String AGENT = "query_check";
    /** 조회 실패를 이만큼 연속으로 참는다 */
    static final int MAX_POLL_ERRORS = 3;
    /** 취소를 보낸 뒤 에이전트가 멈추기를 기다리는 시간 */
    private static final Duration CANCEL_GRACE = Duration.ofSeconds(30);

    static final String DEFAULT_INTENT = "의도 미입력. 개발자가 제출한 SQL의 성능과 운영 영향을 점검한다.";

    private final RestClient restClient;
    private final Duration timeout;
    private final Duration pollInterval;
    private final AiJobTracker tracker;

    /** base-url, API 키(X-API-Key), 대기 시간으로 구성 */
    public QueryCheckAiClient(AiProperties properties, AiJobTracker tracker) {
        this.tracker = tracker;
        SimpleClientHttpRequestFactory factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(Duration.ofSeconds(5));
        factory.setReadTimeout(Duration.ofSeconds(30));
        RestClient.Builder builder = RestClient.builder().baseUrl(properties.baseUrl()).requestFactory(factory);
        if (properties.apiKey() != null && !properties.apiKey().isBlank()) {
            builder.defaultHeader("X-API-Key", properties.apiKey());
        }
        this.restClient = builder.build();
        this.timeout = properties.timeout();
        this.pollInterval = properties.pollInterval();
    }

    @Override
    public AiDiagnosis diagnose(AiDiagnoseRequest request) {
        AiToolSession session = request.toolSession();
        if (session == null) {
            throw new IllegalStateException("MCP 도구 세션이 없어 query-check 에이전트를 부를 수 없습니다");
        }
        JsonNode created = restClient.post()
                .uri("/v1/query-checks")
                .contentType(MediaType.APPLICATION_JSON)
                .body(body(request, session))
                .retrieve()
                .body(JsonNode.class);
        String checkId = created == null ? null : text(created, "id");
        if (checkId == null) {
            throw new IllegalStateException("query-check 에이전트가 점검 id 없이 응답했습니다");
        }
        tracker.submitted(request.analysisId(), AGENT, checkId, statusOr(created, "queued"),
                session.target().targetId(), session.target().environment());
        JsonNode result = await(request.analysisId(), checkId);
        return toDiagnosis(result);
    }

    /** 검증은 rewrite 에이전트 계약이 정해지면 구현한다(파이프라인은 지금 검증 단계를 건너뜀) */
    @Override
    public AiVerification verify(AiVerifyRequest request) {
        throw new UnsupportedOperationException("개선안 검증은 아직 연동하지 않았습니다");
    }

    /** 요청 본문. 토큰은 tool_session에만 넣고 로그에 남기지 않는다 */
    Map<String, Object> body(AiDiagnoseRequest request, AiToolSession session) {
        Map<String, Object> target = new LinkedHashMap<>();
        target.put("target_id", session.target().targetId());
        target.put("environment", session.target().environment());
        target.put("allow_explain_analyze", session.target().allowExplainAnalyze());
        Map<String, Object> toolSession = new LinkedHashMap<>();
        toolSession.put("mcp_url", session.mcpUrl());
        toolSession.put("token", session.token());
        toolSession.put("target", target);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("target_id", session.target().targetId());
        body.put("sql", request.sql());
        body.put("intent", request.intent() == null || request.intent().isBlank() ? DEFAULT_INTENT : request.intent());
        body.put("latency_target_ms", request.serviceProfile().slaMs());
        body.put("options", Map.of("language", "ko"));
        body.put("client_ref", request.analysisId().toString());
        body.put("tool_session", toolSession);
        // 백엔드가 이미 뜬 계획(#120). 있으면 에이전트는 EXPLAIN을 다시 뜨지 않는다. 같은 쿼리는 sql_hash로 판별
        if (request.plans() != null) {
            body.put("plans", request.plans());
        }
        return body;
    }

    /**
     * 끝날 때까지 조회. 상태가 바뀌면 기록하고, 끝나면 응답 원문을 남긴다.
     * 사용자 취소 → 에이전트 취소 후 AiCancelledException, 시간 초과 → 에이전트 취소 후 실패.
     */
    private JsonNode await(UUID analysisId, String checkId) {
        Instant deadline = Instant.now().plus(timeout);
        Instant cancelDeadline = null;
        String lastStatus = null;
        int errors = 0;
        while (true) {
            JsonNode job;
            try {
                job = restClient.get().uri("/v1/query-checks/{id}", checkId).retrieve().body(JsonNode.class);
                errors = 0;
            } catch (RestClientException e) {
                if (++errors >= MAX_POLL_ERRORS) {
                    throw new IllegalStateException("query-check 결과 조회가 %d번 연속 실패했습니다".formatted(errors), e);
                }
                log.warn("query-check 조회 실패({}번째), 다시 시도: id={}", errors, checkId);
                sleep();
                continue;
            }
            String status = job == null ? null : text(job, "status");
            boolean finished = "done".equals(status) || "failed".equals(status) || "cancelled".equals(status);
            if (finished) {
                tracker.updated(analysisId, status, errorCodeOrNull(job), job.toString());
            } else if (status != null && !status.equals(lastStatus)) {
                tracker.updated(analysisId, status, null, null);
            }
            lastStatus = status;
            if (cancelDeadline != null) {
                // 사용자 취소 중: 에이전트가 멈추면(또는 끝나 버려도) 취소로 끝낸다
                if (finished || Instant.now().isAfter(cancelDeadline)) {
                    throw new AiCancelledException();
                }
            } else if ("done".equals(status) || "failed".equals(status)) {
                return job;
            } else if ("cancelled".equals(status)) {
                throw new IllegalStateException("query-check 점검이 에이전트에서 취소되었습니다");
            } else if (tracker.cancelRequested(analysisId)) {
                cancel(checkId);
                cancelDeadline = Instant.now().plus(CANCEL_GRACE);
            } else if (Instant.now().isAfter(deadline)) {
                cancel(checkId);
                throw new IllegalStateException("query-check 점검이 %d초 안에 끝나지 않았습니다".formatted(timeout.toSeconds()));
            }
            sleep();
        }
    }

    private void cancel(String checkId) {
        try {
            restClient.post().uri("/v1/query-checks/{id}/cancel", checkId).retrieve().toBodilessEntity();
        } catch (RestClientException e) {
            log.warn("query-check 취소 요청 실패: id={}", checkId, e);
        }
    }

    private void sleep() {
        try {
            Thread.sleep(pollInterval);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("query-check 결과를 기다리다 중단되었습니다", e);
        }
    }

    /**
     * dba_report → 판정. 실패(status=failed)여도 레포트가 있으면 판정으로 바꾸고 이유에 실패 코드를 붙인다.
     * 결론 → 판정: no_issue NORMAL, rewrite_recommended FIX, ops_action OPS_ACTION, needs_review·그 밖 NEEDS_REVIEW.
     */
    static AiDiagnosis toDiagnosis(JsonNode job) {
        JsonNode report = job.get("dba_report");
        if (report == null || report.isNull()) {
            throw new IllegalStateException("query-check 에이전트가 레포트 없이 끝났습니다: " + errorCode(job));
        }
        String conclusion = text(report, "conclusion");
        Verdict verdict = verdictOf(conclusion);
        String reason = text(report, "headline");
        if (reason == null) {
            reason = "결론: " + conclusion;
        }
        if ("failed".equals(text(job, "status"))) {
            reason = "[점검 일부 실패: %s] %s".formatted(errorCode(job), reason);
        }
        List<AiSignal> signals = new ArrayList<>();
        JsonNode bottlenecks = report.get("bottlenecks");
        if (bottlenecks != null && bottlenecks.isArray()) {
            for (JsonNode b : bottlenecks) {
                JsonNode nodeId = b.get("node_id");
                signals.add(new AiSignal(text(b, "signal"),
                        nodeId != null && nodeId.isNumber() ? nodeId.asInt() : null,
                        null, text(b, "claim")));
            }
        }
        return new AiDiagnosis(verdict, reason, signals, conclusion, report);
    }

    /** 에이전트 결론 → 판정(ai-contract 판정 확장안) */
    static Verdict verdictOf(String conclusion) {
        if (conclusion == null) {
            return Verdict.NEEDS_REVIEW;
        }
        return switch (conclusion) {
            case "no_issue" -> Verdict.NORMAL;
            case "rewrite_recommended" -> Verdict.FIX;
            case "ops_action" -> Verdict.OPS_ACTION;
            default -> Verdict.NEEDS_REVIEW;
        };
    }

    private static String statusOr(JsonNode node, String fallback) {
        String status = text(node, "status");
        return status == null ? fallback : status;
    }

    private static String errorCodeOrNull(JsonNode job) {
        JsonNode error = job.get("error");
        return error == null || error.isNull() ? null : text(error, "code");
    }

    private static String errorCode(JsonNode job) {
        JsonNode error = job.get("error");
        return error == null || error.isNull() ? "unknown" : String.valueOf(text(error, "code"));
    }

    private static String text(JsonNode node, String field) {
        JsonNode v = node.get(field);
        return v == null || v.isNull() ? null : v.asString();
    }
}
