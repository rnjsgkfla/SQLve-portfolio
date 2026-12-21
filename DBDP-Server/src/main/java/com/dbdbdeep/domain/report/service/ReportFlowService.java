package com.dbdbdeep.domain.report.service;

import com.dbdbdeep.domain.analysis.dto.RewriteCandidates;
import com.dbdbdeep.domain.report.client.RewriteClient;
import com.dbdbdeep.domain.report.dto.ReportBuildRequest;
import com.dbdbdeep.domain.report.entity.ReportStageInput;
import com.dbdbdeep.domain.report.exception.ReportNotAvailableException;
import com.dbdbdeep.domain.report.repository.ReportStageInputRepository;
import com.dbdbdeep.domain.toolsession.dto.CheckSpec;
import com.dbdbdeep.domain.toolsession.dto.ToolSessionCreateRequest;
import com.dbdbdeep.domain.toolsession.entity.ToolSessionPurpose;
import com.dbdbdeep.domain.toolsession.service.ToolSessionService;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Value;
import org.slf4j.LoggerFactory;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.RejectedExecutionException;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import java.util.stream.StreamSupport;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/** The four branches share one durable boundary. No approval or DB application happens here. */
@Service
public class ReportFlowService {
    private final RewriteClient rewrite;
    private final ReportStageInputRepository inputs;
    private final JsonMapper json;
    private final ToolSessionService sessions;
    private final Clock clock;
    private final ConcurrentHashMap<UUID, OwnerLock> locks = new ConcurrentHashMap<>();

    @Autowired
    public ReportFlowService(RewriteClient rewrite, ReportStageInputRepository inputs, JsonMapper json,
                             ToolSessionService sessions) {
        this(rewrite, inputs, json, sessions, Clock.systemUTC());
    }

    ReportFlowService(RewriteClient rewrite, ReportStageInputRepository inputs, JsonMapper json,
                      ToolSessionService sessions, Clock clock) {
        this.rewrite = rewrite;
        this.inputs = inputs;
        this.json = json;
        this.sessions = sessions;
        this.clock = clock;
    }

    @Value("${rewrite.verified-shadow:false}")
    private boolean verifiedShadow;
    // No backlog: verification binds to the live request and its current staging snapshot.
    private final ThreadPoolExecutor shadowWorker = new ThreadPoolExecutor(0, 1, 30, TimeUnit.SECONDS,
            new SynchronousQueue<>(), Thread.ofPlatform().daemon().name("verified-rewrite-shadow").factory());

    @PreDestroy
    void stopShadow() {
        shadowWorker.shutdown();
    }

    private void compareInBackground(UUID owner, String type, ReportBuildRequest source, JsonNode request, JsonNode primary) {
        if (!verifiedShadow) return;
        try {
            shadowWorker.execute(() -> {
                IssuedSession scoped = issueToolSession(owner, type, source, request);
                if (scoped.token() == null) {
                    LoggerFactory.getLogger(getClass()).info("verified_shadow status=session_unavailable");
                    return;
                }
                try {
                    ObjectNode body = json.createObjectNode();
                    body.set("request", request);
                    body.put("primary_reason", primary.path("reason_code").asString());
                    var cards = body.putArray("primary_cards");
                    for (JsonNode card : primary.path("candidates")) {
                        if ("passed".equals(card.path("verification").path("semantics").asString())) {
                            cards.add(card.path("proposal"));
                        }
                    }
                    var status = rewrite.verifiedShadow(body, scoped.token());
                    LoggerFactory.getLogger(getClass()).info("verified_shadow status={}", status);
                } catch (RuntimeException ignored) {
                    LoggerFactory.getLogger(getClass()).warn("verified_shadow status=unavailable");
                } finally {
                    closeToolSession(scoped.sessionId());
                }
            });
        } catch (RejectedExecutionException busy) {
            LoggerFactory.getLogger(getClass()).info("verified_shadow status=busy");
        }
    }

    private static final class OwnerLock {
        private int users;
    }

    /** Serialize calls for the same owner. Keep the lock registered while callers are waiting to enter. */
    <T> T withOwnerLock(UUID ownerId, Supplier<T> action) {
        OwnerLock lock = locks.compute(ownerId, (id, current) -> {
            OwnerLock registered = current == null ? new OwnerLock() : current;
            registered.users++;
            return registered;
        });
        try {
            synchronized (lock) {
                return action.get();
            }
        } finally {
            locks.computeIfPresent(ownerId, (id, registered) -> --registered.users == 0 ? null : registered);
        }
    }

    /** Longer than the Rewrite call (rewrite.timeout, 120s by default); closed as soon as the call returns. */
    static final int TOOL_SESSION_TTL_SECONDS = 300;
    static final int TOOL_SESSION_MAX_CALLS = 20;

    /** state: issued | no_bindings | target_mismatch | unavailable. Without a token Rewrite stays unverified. */
    record IssuedSession(String state, String sessionId, String token) {
    }

    /**
     * A backend-issued MCP rewrite session (DBDP-MCP#29) bound to the target and the SQL and bindings Rewrite will use.
     * Rewrite compares the session's digest with its own request and refuses any other binding, so the bindings here
     * must be the ones Rewrite selects (Monitoring: {@link #selectedParameters}). Failure never blocks Rewrite.
     */
    private IssuedSession issueToolSession(UUID ownerId, String ownerType, ReportBuildRequest source, JsonNode request) {
        boolean monitoring = "monitoring".equals(source.sourceType());
        String sql = monitoring ? request.path("query").path("query_text").asString() : request.path("sql").asString();
        JsonNode parameters = monitoring ? selectedParameters(request) : request.path("parameters");
        if (parameters == null || !parameters.isObject()) {
            return new IssuedSession("no_bindings", null, null);  // Rewrite holds this request without external calls
        }
        try {
            UUID analysisId = "analysis".equals(ownerType) ? ownerId : null;
            Map<String, Object> values = json.treeToValue(parameters, Map.class);
            var created = sessions.create(new ToolSessionCreateRequest(ToolSessionPurpose.REWRITE,
                    new CheckSpec(sql, values, null), null, TOOL_SESSION_TTL_SECONDS, TOOL_SESSION_MAX_CALLS, analysisId));
            if (!source.entry().targetId().equals(created.target().targetId())) {
                closeToolSession(created.sessionId());  // never let Rewrite query a database other than the diagnosed one
                return new IssuedSession("target_mismatch", null, null);
            }
            return new IssuedSession("issued", created.sessionId(), created.token());
        } catch (RuntimeException e) {
            return new IssuedSession("unavailable", null, null);
        }
    }

    private void closeToolSession(String sessionId) {
        if (sessionId == null) {
            return;
        }
        try {
            sessions.close(sessionId);
        } catch (RuntimeException e) {
            // expires on its own; MCP closes the target connection at its next introspect
        }
    }

    /**
     * The binding sample DBDP-Agent rewrite.input.handoff.select_parameters picks: {} without placeholders; otherwise
     * the newest sample, among those equal to a bound plan's params_used when there is one. Null when none qualifies.
     */
    static JsonNode selectedParameters(JsonNode handoff) {
        JsonNode query = handoff.path("query");
        if (query.path("param_count").asInt(-1) == 0) {
            return tools.jackson.databind.node.JsonNodeFactory.instance.objectNode();
        }
        JsonNode plan = handoff.path("plan");
        boolean boundPlan = plan.isObject() && !plan.path("generic_plan").asBoolean(false)
                && plan.path("params_used").isArray();
        JsonNode best = null;
        OffsetDateTime newest = null;
        for (JsonNode sample : query.path("sample_params")) {
            if (boundPlan && !sample.path("values").equals(plan.path("params_used"))) {
                continue;
            }
            OffsetDateTime at = OffsetDateTime.parse(sample.path("observed_at").asString());
            if (newest == null || at.isAfter(newest)) {
                newest = at;
                best = sample.path("values");
            }
        }
        if (best == null) {
            return null;
        }
        ObjectNode parameters = tools.jackson.databind.node.JsonNodeFactory.instance.objectNode();
        int position = 1;
        for (JsonNode value : best) {
            parameters.set(String.valueOf(position++), value);
        }
        return parameters;
    }

    public ReportBuildRequest prepare(UUID ownerId, String ownerType, ReportBuildRequest original) {
        return prepare(ownerId, ownerType, original, false);
    }

    ReportBuildRequest prepare(UUID ownerId, String ownerType, ReportBuildRequest original, boolean retryRewrite) {
        return withOwnerLock(ownerId, () -> prepareInput(ownerId, ownerType, original, retryRewrite));
    }

    private ReportBuildRequest prepareInput(UUID ownerId, String ownerType, ReportBuildRequest original,
                                            boolean retryRewrite) {
        var previous = inputs.findById(ownerId);
        if (previous.isPresent()) {
            if (!ownerType.equals(previous.get().getOwnerType())) {
                throw new ReportNotAvailableException("보고서 입력의 소유 경로가 다릅니다.");
            }
            JsonNode packet = json.readTree(previous.get().getPacketJson());
            if (packet.hasNonNull("report_request")) {
                if (!retryRewrite || !retryableFailure(packet)) {
                    return json.treeToValue(packet.get("report_request"), ReportBuildRequest.class);
                }
            } else if (packet.hasNonNull("prepare_started_at") && clock.instant().isBefore(
                    Instant.parse(packet.path("prepare_started_at").asString()).plus(rewrite.timeout()).plusSeconds(30))) {
                throw new ReportNotAvailableException("보고서 입력을 준비 중입니다. 잠시 후 다시 시도하세요.");
            }
        }
        boolean required = required(original);
        ObjectNode packet = json.createObjectNode();
        packet.put("version", "1");
        packet.put("entry", original.entry().type());
        packet.put("rewrite_required", required);
        packet.set("diagnosis", original.payload());
        if (original.plans() != null) {
            packet.set("plans", original.plans()); // 백엔드 저장 계획(#120). 보고서 실행계획 부분의 근거
        }
        packet.put("rewrite_status", required ? "running" : "not_required");
        packet.put("report_status", "pending");
        packet.put("prepare_started_at", clock.instant().toString());
        var input = previous.orElseGet(() -> ReportStageInput.of(ownerId, ownerType, null));
        input.update(json.writeValueAsString(packet));
        ReportStageInput saved;
        try {
            saved = inputs.saveAndFlush(input);
        } catch (DataIntegrityViolationException | OptimisticLockingFailureException e) {
            throw new ReportNotAvailableException("다른 요청이 보고서 입력을 준비 중입니다. 잠시 후 다시 시도하세요.");
        }
        ReportBuildRequest prepared = original;
        String blocked = required ? handoffBlocked(original) : null;
        if (blocked != null) {
            // Monitoring could not observe the SQL text or its bindings: do not call Rewrite, keep the agent's reasons.
            JsonNode status = original.payload().path("rewrite_handoff_status");
            packet.put("rewrite_status", "blocked");
            packet.put("rewrite_error_code", "handoff_" + blocked);
            packet.set("rewrite_blocked_reasons", status.path("reasons").isArray()
                    ? status.path("reasons") : json.createArrayNode().add("handoff_missing"));
            prepared = withUnverified(original, "Monitoring이 Rewrite에 넘길 SQL 원문 또는 바인딩 값을 관측하지 못해 "
                    + "Rewrite를 호출하지 않았습니다. 값을 추측하지 않습니다.");
        } else if (required) {
            String sessionId = null;
            try {
                JsonNode request = rewriteRequest(original);
                packet.set("rewrite_request", request);
                var session = issueToolSession(ownerId, ownerType, original, request);
                packet.put("rewrite_tool_session", session.state());
                sessionId = session.sessionId();
                JsonNode result;
                try {
                    result = rewrite.rewrite(request, session.token());
                } finally {
                    closeToolSession(sessionId);
                }
                String handoff = validateResult(original, request, result);
                // 후보 ID(#160)를 붙여 저장한다. 분석 상세·후보 실측·승인 요청이 같은 ID를 쓴다
                RewriteCandidates.assignIds(result);
                if ("issued".equals(session.state())) {
                    compareInBackground(ownerId, ownerType, original, request, result);
                }
                packet.set("rewrite_result", result);
                packet.put("rewrite_status", result.path("status").asString());
                // 빌더 v1에는 대표 후보를 보내고, 분석 상세에 쓸 전체 후보 목록은 별도로 보관한다.
                ObjectNode reportResult = (ObjectNode) result.deepCopy();
                reportResult.remove("candidates");
                prepared = original.withPayload("rewrite", handoff, reportResult);
            } catch (RuntimeException e) {
                // No exception body/SQL/credentials in errors; raw diagnosis stays separately inspectable.
                String message = "Rewrite를 완료하지 못했습니다. 입력 SQL·바인딩과 Rewrite 서비스 설정을 확인하세요.";
                packet.put("rewrite_status", "failed");
                packet.put("rewrite_error", message);
                packet.put("rewrite_error_code", rewriteErrorCode(e));
                prepared = withUnverified(original, message);
            }
        }
        packet.set("report_request", json.valueToTree(prepared));
        packet.remove("prepare_started_at");
        saved.update(json.writeValueAsString(packet));
        try {
            inputs.saveAndFlush(saved);
        } catch (OptimisticLockingFailureException e) {
            throw new ReportNotAvailableException("보고서 입력이 갱신됐습니다. 잠시 후 다시 시도하세요.");
        }
        return prepared;
    }

    private static boolean retryableFailure(JsonNode packet) {
        return "failed".equals(packet.path("rewrite_status").asString())
                && Set.of("not_configured", "service_unavailable").contains(packet.path("rewrite_error_code").asString());
    }

    private static String rewriteErrorCode(RuntimeException error) {
        if (error instanceof IllegalStateException) {
            return "not_configured";
        }
        if (error instanceof HttpClientErrorException response && response.getStatusCode().value() == 429) {
            return "service_unavailable";
        }
        if (error instanceof IllegalArgumentException || error instanceof HttpClientErrorException
                || error.getClass() == RestClientException.class) {
            return "invalid_input_or_response";
        }
        return "service_unavailable";
    }

    static boolean required(ReportBuildRequest source) {
        JsonNode p = source.payload();
        if ("query_check".equals(source.sourceType())) {
            return "rewrite_recommended".equals(p.path("dba_report").path("conclusion").asString());
        }
        return "monitoring".equals(source.sourceType())
                && "tuning_agent".equals(p.path("route").asString())
                && p.path("report").path("tuning_target").path("needed").asBoolean(false);
    }

    /** The diagnosis with one more "not verified" line; the stored original diagnosis is not modified. */
    private ReportBuildRequest withUnverified(ReportBuildRequest original, String message) {
        ObjectNode payload = (ObjectNode) original.payload().deepCopy();
        String key = "monitoring".equals(original.sourceType()) ? "report" : "dba_report";
        ((ObjectNode) payload.get(key)).withArray("unverified").add(message);
        return original.withPayload(original.sourceType(), original.sourceId(), payload);
    }

    /**
     * Monitoring hands over its own Rewrite input (DBDP-Agent docs/api-spec.md 4.7). Null when it is ready to send,
     * otherwise the agent's status (incomplete, not_applicable) or "missing" for an agent that builds none.
     */
    static String handoffBlocked(ReportBuildRequest source) {
        if (!"monitoring".equals(source.sourceType())) {
            return null;
        }
        String status = source.payload().path("rewrite_handoff_status").path("status").asString("");
        if ("ready".equals(status) && source.payload().path("rewrite_handoff").isObject()) {
            return null;
        }
        return status.isEmpty() ? "missing" : status;
    }

    private JsonNode rewriteRequest(ReportBuildRequest source) {
        if ("query_check".equals(source.sourceType())) {
            JsonNode r = source.payload().get("rewrite_request");
            if (r == null || !r.isObject() || !source.sourceId().equals(r.path("report_id").asString())
                    || !source.entry().targetId().equals(r.path("target_id").asString())
                    || !"query_check".equals(r.path("source").asString())
                    || !r.path("sql").equals(source.payload().path("dba_report").path("sql"))
                    || !r.path("parameters").equals(source.payload().path("dba_report").path("parameters"))) {
                throw new IllegalArgumentException("Missing or inconsistent rewrite_request");
            }
            return r;
        }
        // Forwarded as is. The agent built it from observed results only; check it belongs to this diagnosis.
        JsonNode handoff = source.payload().get("rewrite_handoff");
        JsonNode queryids = source.payload().path("report").path("tuning_target").path("queryids");
        if (!source.sourceId().equals(handoff.path("diagnosis_id").asString())
                || !source.entry().targetId().equals(handoff.path("target").path("target_id").asString())
                || queryids.size() != 1 || !queryids.get(0).equals(handoff.path("query").path("queryid"))
                || !handoff.path("query").path("query_text").isString()) {
            throw new IllegalArgumentException("Monitoring handoff does not belong to this diagnosis");
        }
        return handoff;
    }

    /** Bindings Rewrite may have used: {} without placeholders, otherwise one observed sample as {"1": v1, ...}. */
    private boolean observedParameters(JsonNode handoff, JsonNode parameters) {
        JsonNode query = handoff.path("query");
        if (query.path("param_count").asInt(-1) == 0) {
            return parameters.isObject() && parameters.isEmpty();
        }
        for (JsonNode sample : query.path("sample_params")) {
            ObjectNode expected = json.createObjectNode();
            int position = 1;
            for (JsonNode value : sample.path("values")) {
                expected.set(String.valueOf(position++), value);
            }
            if (expected.equals(parameters)) {
                return true;
            }
        }
        return false;
    }

    private String validateResult(ReportBuildRequest source, JsonNode request, JsonNode result) {
        if (result == null || !result.isObject()) {
            throw new IllegalArgumentException("Missing Rewrite result");
        }
        JsonNode handoff = result.path("report_handoff");
        String id = handoff.path("handoff_id").asString(null);
        boolean monitoring = "monitoring".equals(source.sourceType());
        // Rewrite records its input as the upstream evidence: the handoff itself, or {source, report_id, report}.
        boolean upstreamMatches = handoff.path("evidence").isArray() && StreamSupport.stream(
                handoff.path("evidence").spliterator(), false).anyMatch(e -> {
                    JsonNode data = e.path("data");
                    return "upstream_report".equals(e.path("kind").asString()) && (monitoring
                            ? data.path("diagnosis_id").equals(request.path("diagnosis_id"))
                                    && data.path("query").path("queryid").equals(request.path("query").path("queryid"))
                                    && data.path("query").path("query_text").equals(request.path("query").path("query_text"))
                            : data.path("source").equals(request.path("source"))
                                    && data.path("report_id").equals(request.path("report_id"))
                                    && data.path("report").equals(request.path("report")));
                });
        JsonNode sql = monitoring ? request.path("query").path("query_text") : request.path("sql");
        JsonNode parameters = handoff.path("query").path("parameters");
        boolean parametersMatch = monitoring ? observedParameters(request, parameters)
                : request.path("parameters").equals(parameters);
        boolean correlated = !monitoring
                || (request.path("diagnosis_id").equals(handoff.path("correlation").path("diagnosis_id"))
                    && request.path("query").path("queryid").equals(handoff.path("correlation").path("queryid")));
        if (id == null || id.isBlank()
                || !upstreamMatches || !parametersMatch || !correlated
                || !Set.of("candidate_ready", "candidate_unverified", "report_only").contains(result.path("status").asString())
                || !"pending".equals(result.path("approval").asString())
                || !result.path("applied").isBoolean() || result.path("applied").asBoolean()
                || !source.entry().targetId().equals(result.path("target_id").asString())
                || !source.entry().targetId().equals(handoff.path("correlation").path("target_id").asString())
                || !sql.equals(result.path("original_sql"))
                || !sql.equals(handoff.path("query").path("original_sql"))
                || !result.path("status").equals(handoff.path("decision").path("status"))
                || !result.path("reason_code").equals(handoff.path("decision").path("reason_code"))
                || !result.path("candidate").equals(handoff.path("candidate"))) {
            throw new IllegalArgumentException("Rewrite identity mismatch");
        }
        return id;
    }

    public JsonNode get(UUID ownerId, String ownerType) {
        var input = inputs.findById(ownerId).filter(i -> ownerType.equals(i.getOwnerType()))
                .orElseThrow(() -> new ReportNotAvailableException("보고서 단계에 도달한 데이터가 아직 없습니다."));
        return json.readTree(input.getPacketJson());
    }

    boolean hasInput(UUID ownerId) {
        return inputs.existsById(ownerId);
    }

    /** Called by ReportService while it holds the owner lock through rendering. */
    public void rendered(UUID ownerId, ReportBuildRequest request, boolean success) {
        try {
            updateRenderStatus(ownerId, request, success);
        } catch (OptimisticLockingFailureException e) {
            if (success) {
                updateRenderStatus(ownerId, request, true);
            }
        }
    }

    private void updateRenderStatus(UUID ownerId, ReportBuildRequest request, boolean success) {
        inputs.findById(ownerId).ifPresent(input -> {
            ObjectNode packet = (ObjectNode) json.readTree(input.getPacketJson());
            if (!packet.path("report_request").equals(json.valueToTree(request))
                    || "done".equals(packet.path("report_status").asString())) {
                return;
            }
            packet.put("report_status", success ? "done" : "failed");
            input.update(json.writeValueAsString(packet));
            inputs.saveAndFlush(input);
        });
    }
}
