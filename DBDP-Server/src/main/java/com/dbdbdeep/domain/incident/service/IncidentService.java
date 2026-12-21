package com.dbdbdeep.domain.incident.service;

import com.dbdbdeep.domain.incident.client.MonitoringAgentClient;
import com.dbdbdeep.domain.incident.config.IncidentConfig;
import com.dbdbdeep.domain.incident.config.MonitoringAgentProperties;
import com.dbdbdeep.domain.incident.dto.IncidentCreateRequest;
import com.dbdbdeep.domain.incident.dto.IncidentCreatedResponse;
import com.dbdbdeep.domain.incident.dto.IncidentPage;
import com.dbdbdeep.domain.incident.dto.IncidentResponse;
import com.dbdbdeep.domain.incident.dto.IncidentSummary;
import com.dbdbdeep.domain.incident.entity.Incident;
import com.dbdbdeep.domain.incident.entity.IncidentStatus;
import com.dbdbdeep.domain.incident.exception.IncidentNotCancellableException;
import com.dbdbdeep.domain.incident.exception.IncidentNotFoundException;
import com.dbdbdeep.domain.incident.exception.MonitoringAgentException;
import com.dbdbdeep.domain.incident.repository.IncidentRepository;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.notification.entity.NotificationKind;
import com.dbdbdeep.domain.notification.service.NotificationService;
import com.dbdbdeep.domain.report.dto.ReportResponse;
import com.dbdbdeep.domain.report.service.ReportReviewService;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import com.dbdbdeep.global.sql.SqlMasker;
import com.dbdbdeep.domain.report.exception.ReportNotFoundException;
import com.dbdbdeep.domain.report.service.ReportService;
import com.dbdbdeep.domain.toolsession.dto.ToolSessionCreateRequest;
import com.dbdbdeep.domain.toolsession.dto.ToolSessionCreatedResponse;
import com.dbdbdeep.domain.toolsession.entity.ToolSessionPurpose;
import com.dbdbdeep.domain.toolsession.service.ToolSessionService;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Optional;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 운영 진단: 증상을 Monitoring Agent에 맡기고(POST /v1/diagnoses, mode=incident, alert.source=user),
 * 끝날 때까지 조회한 뒤 결과 원문을 남기고 공통 보고서(source_type=monitoring)를 만든다.
 * 에이전트는 incident 도구 세션으로만 대상 DB를 본다(접속 정보는 보내지 않음).
 */
@Slf4j
@Service
public class IncidentService {

    static final int MAX_POLL_ERRORS = 3;
    static final Duration CANCEL_GRACE = Duration.ofSeconds(30);
    private static final Set<String> TERMINAL = Set.of("done", "failed", "cancelled");

    private final MonitoringAgentClient agent;
    private final ToolSessionService toolSessions;
    private final IncidentRepository incidents;
    private final ReportService reports;
    private final JsonMapper jsonMapper;
    private final Executor executor;
    private final Duration timeout;
    private final Duration pollInterval;
    private final Set<UUID> cancelRequests = ConcurrentHashMap.newKeySet();
    private final ReportReviewService review;
    private final NotificationService notifications;
    private final DbConnectionRepository connections;
    private final SqlDisplayMasking masking;
    private final MonitoredConnectionFinder monitored;

    @Autowired
    public IncidentService(MonitoringAgentClient agent, ToolSessionService toolSessions, IncidentRepository incidents,
                           ReportService reports, JsonMapper jsonMapper, MonitoringAgentProperties properties,
                           @Qualifier(IncidentConfig.INCIDENT_EXECUTOR) Executor executor, ReportReviewService review,
                           NotificationService notifications, DbConnectionRepository connections,
                           SqlDisplayMasking masking, MonitoredConnectionFinder monitored) {
        this.masking = masking;
        this.monitored = monitored;
        this.review = review;
        this.notifications = notifications;
        this.connections = connections;
        this.agent = agent;
        this.toolSessions = toolSessions;
        this.incidents = incidents;
        this.reports = reports;
        this.jsonMapper = jsonMapper;
        this.executor = executor;
        this.timeout = properties.timeout();
        this.pollInterval = properties.pollInterval();
    }

    /** 단위 테스트용: 화면 가리기를 켠 상태(#69 규칙), 감시 서버 = 기본 대상(단일 DB) */
    IncidentService(MonitoringAgentClient agent, ToolSessionService toolSessions, IncidentRepository incidents,
                    ReportService reports, JsonMapper jsonMapper, MonitoringAgentProperties properties, Executor executor,
                    ReportReviewService review, NotificationService notifications, DbConnectionRepository connections) {
        this(agent, toolSessions, incidents, reports, jsonMapper, properties, executor, review, notifications, connections,
                new SqlDisplayMasking(true));
    }

    /** 단위 테스트용: 감시 서버 = 기본 대상(단일 DB) */
    IncidentService(MonitoringAgentClient agent, ToolSessionService toolSessions, IncidentRepository incidents,
                    ReportService reports, JsonMapper jsonMapper, MonitoringAgentProperties properties, Executor executor,
                    ReportReviewService review, NotificationService notifications, DbConnectionRepository connections,
                    SqlDisplayMasking masking) {
        this(agent, toolSessions, incidents, reports, jsonMapper, properties, executor, review, notifications, connections,
                masking, new MonitoredConnectionFinder(connections,
                        new com.dbdbdeep.domain.monitoring.service.MetricTargets("target-db:5432", null)));
    }

    /** 서버가 다시 뜨면 조회 중이던 진단은 이어 볼 수 없다(도구 세션 토큰이 메모리에만 있음): 실패로 정리 */
    @EventListener(ApplicationReadyEvent.class)
    public void abandonRunning() {
        incidents.findAll().stream().filter(i -> i.getStatus() == IncidentStatus.RUNNING).forEach(i -> {
            if (i.getAgentId() != null && agent.enabled()) {
                agent.cancel(i.getAgentId());
            }
            i.finished(IncidentStatus.FAILED, i.getAgentStatus(), "server_restarted", "서버 재시작으로 진단 조회가 중단되었습니다.", null);
            incidents.save(i);
        });
    }

    /** 접수: 도구 세션 발급 → 에이전트 접수까지 동기로 하고(같은 대상 진단 중이면 바로 409), 조회는 백그라운드 */
    public IncidentCreatedResponse create(IncidentCreateRequest request, String employeeNo) {
        if (!agent.enabled()) {
            throw MonitoringAgentException.unavailable("Monitoring Agent가 설정되지 않았습니다.");
        }
        if (request.connectionId() != null && !connections.existsById(request.connectionId())) {
            throw new ConnectionNotFoundException();
        }
        UUID id = UUID.randomUUID();
        Submitted s = submit(id, alert(request.symptom(), blankToNull(request.sql()), blankToNull(request.severity())),
                request.connectionId());
        Incident incident = Incident.submitted(id, request.symptom(), blankToNull(request.sql()),
                blankToNull(request.severity()), employeeNo, s.agentId(), s.agentStatus(),
                s.session().target().targetId(), s.session().target().environment()).connection(request.connectionId());
        incidents.save(incident);
        log.info("운영 진단 접수: incidentId={}, agentId={}, by={}", id, s.agentId(), employeeNo);
        executor.execute(() -> watch(id, s.agentId(), s.session().sessionId()));
        return new IncidentCreatedResponse(id, IncidentStatus.RUNNING.name());
    }

    private record Submitted(ToolSessionCreatedResponse session, String agentId, String agentStatus) {
    }

    /** 도구 세션 발급 → 에이전트 접수(동기). 실패하면 세션을 닫고 예외 */
    private Submitted submit(UUID id, JsonNode alert, UUID connectionId) {
        ToolSessionCreatedResponse session;
        try {
            session = toolSessions.create(new ToolSessionCreateRequest(ToolSessionPurpose.INCIDENT, null, null, null,
                    null, null, connectionId));
        } catch (RuntimeException e) {
            log.warn("운영 진단 도구 세션 발급 실패", e);
            throw MonitoringAgentException.unavailable("도구 세션을 발급하지 못했습니다.");
        }
        JsonNode created;
        try {
            created = agent.submit(body(id, alert, session));
        } catch (RuntimeException e) {
            closeSession(session.sessionId());
            throw e;
        }
        return new Submitted(session, created.get("id").asString(), created.path("status").asString("queued"));
    }

    // ---------- 자동 감지 장애(#109) ----------

    /** 진행 중인 자동 장애 */
    public Optional<Incident> openAuto() {
        return incidents.findFirstBySourceAndResolvedAtIsNullOrderByDetectedAtDesc(Incident.SOURCE_AUTO);
    }

    /**
     * 자동 감지 장애를 열고 상한 안이면 Monitoring 진단을 바로 부른다(버튼 없음).
     * 상한: 같은 장애는 1번(이후 갱신 때 다시 부르지 않음), 대상별 cooldown에 1번, 동시 1건.
     * 진단을 부르지 못하면 장애는 SKIPPED로 남기고 이유를 diagnosis_note에 적는다.
     *
     * @param alert Alertmanager 형식 경보(alert.source=alertmanager)
     */
    public Incident openDetected(String summary, String severity, List<String> rules, JsonNode alert,
                                 JsonNode evidence, Instant now, Duration cooldown) {
        UUID id = UUID.randomUUID();
        Incident incident = incidents.save(Incident.detected(id, summary, severity, String.join(",", rules),
                alert.toString(), evidence == null ? null : evidence.toString(), now, null, null));
        String skip = skipReason(now, cooldown);
        // 장애가 난 서버(감시 서버, 운영)를 조사한다(#192). 기본 대상(스테이징)으로 넘기지 않는다
        Optional<MonitoredConnectionFinder.Found> found = skip == null ? monitored.find() : Optional.empty();
        if (skip == null && found.isEmpty()) {
            skip = "진단 생략: 운영 연결 미등록";
        }
        if (skip != null) {
            notifications.toDbas(NotificationKind.INCIDENT_DETECTED, "장애 감지: " + rulesLabel(rules),
                    summaryForAlert(summary) + " (" + skip + ")", NotificationService.LINK_INCIDENT, id, null);
            incident.skipped(skip);
            log.info("자동 장애 열림(진단 생략: {}): incidentId={}, rules={}", skip, id, rules);
            return incidents.save(incident);
        }
        notifications.toDbas(NotificationKind.INCIDENT_DETECTED, "장애 감지: " + rulesLabel(rules),
                summaryForAlert(summary), NotificationService.LINK_INCIDENT, id, null);
        Submitted s;
        try {
            s = submit(id, alert, found.get().connectionId());
        } catch (MonitoringAgentException e) {
            incident.skipped("INCIDENT_TARGET_BUSY".equals(e.getCode())
                    ? "진단 생략: 같은 대상에 진행 중인 진단이 있음" : "진단 접수 실패: " + e.getMessage());
            log.warn("자동 장애 진단 접수 실패: incidentId={}, code={}", id, e.getCode());
            return incidents.save(incident);
        }
        incident.submittedToAgent(s.agentId(), s.agentStatus(), s.session().target().targetId(),
                s.session().target().environment());
        incident.connection(found.get().connectionId());
        Incident saved = incidents.save(incident);
        log.info("자동 장애 열림, 진단 접수: incidentId={}, agentId={}, rules={}", id, s.agentId(), rules);
        executor.execute(() -> watch(id, s.agentId(), s.session().sessionId()));
        return saved;
    }

    /** 진단을 부르지 않을 이유. 부를 수 있으면 null */
    String skipReason(Instant now, Duration cooldown) {
        if (!agent.enabled()) {
            return "진단 생략: Monitoring Agent 미설정";
        }
        if (incidents.existsByStatus(IncidentStatus.RUNNING)) {
            return "진단 생략: 진행 중인 진단이 있음";
        }
        return incidents.findFirstBySourceAndAgentIdIsNotNullOrderByCreatedAtDesc(Incident.SOURCE_AUTO)
                .filter(last -> last.getCreatedAt() != null && last.getCreatedAt().plus(cooldown).isAfter(now))
                .map(last -> "진단 생략(상한): 대상별 %d분에 1번".formatted(cooldown.toMinutes()))
                .orElse(null);
    }

    /** 이상이 이어짐: 마지막 감지 시각과 규칙만 갱신(진단은 다시 부르지 않음) */
    public void stillFiring(UUID id, List<String> rules, String severity, Instant now) {
        update(id, i -> i.seen(now, rules, severity));
    }

    /** 회복 */
    public void resolve(UUID id, Instant now) {
        update(id, i -> i.resolved(now));
        notifications.toDbas(NotificationKind.INCIDENT_RESOLVED, "장애 회복",
                "자동 감지 장애의 지표가 정상으로 돌아왔습니다.", NotificationService.LINK_INCIDENT, id, null);
        log.info("자동 장애 회복: incidentId={}", id);
    }

    public IncidentResponse get(UUID id) {
        Incident i = incidents.findById(id).orElseThrow(IncidentNotFoundException::new);
        // 진단 원문(진행 정보 포함)과 신고 SQL은 화면 가리기를 켰을 때만 상수를 가린다(#121, #135). 원문은 DB에만 남는다
        JsonNode result = i.getResultJson() == null ? null : masking.json(jsonMapper.readTree(i.getResultJson()));
        UUID reportId = reports.forIncident(id).map(r -> r.summary().reportId()).orElse(null);
        JsonNode evidence = i.getEvidenceJson() == null ? null : jsonMapper.readTree(i.getEvidenceJson());
        return IncidentResponse.of(i, result, reportId, evidence, masking.sql(i.getSqlText()),
                masking.message(i.getErrorMessage()));
    }

    public IncidentPage list(int page, int size) {
        var p = incidents.findAllByOrderByCreatedAtDesc(PageRequest.of(page, size));
        return new IncidentPage(p.map(IncidentSummary::from).getContent(), page, size, p.getTotalElements());
    }

    public void requestCancel(UUID id) {
        Incident i = incidents.findById(id).orElseThrow(IncidentNotFoundException::new);
        if (i.getStatus().finished()) {
            throw new IncidentNotCancellableException();
        }
        cancelRequests.add(id);
    }

    public ReportResponse report(UUID id) {
        incidents.findById(id).orElseThrow(IncidentNotFoundException::new);
        return reports.forIncident(id).orElseThrow(ReportNotFoundException::new);
    }

    /** 보고서 다시 만들기(Builder 장애 등). 이미 있으면 그것 */
    public ReportResponse rebuildReport(UUID id) {
        return buildReportFor(id, true);
    }

    private ReportResponse buildReportFor(UUID id, boolean retryRewrite) {
        Incident i = incidents.findById(id).orElseThrow(IncidentNotFoundException::new);
        JsonNode alert = i.getAlertJson() != null ? jsonMapper.readTree(i.getAlertJson())
                : alert(i.getSymptom(), i.getSqlText(), i.getSeverity());
        return reports.buildForIncident(id, i.getAgentId(), i.getAgentStatus(), i.getTargetId(), i.getEnvironment(),
                alert, i.getResultJson(), retryRewrite);
    }

    /** 끝날 때까지 조회 → 결과 저장 → 보고서. 도구 세션은 성공·실패·취소 모두 닫는다 */
    void watch(UUID id, String agentId, String sessionId) {
        try {
            JsonNode job = await(id, agentId);
            String status = job.path("status").asString();
            String code = job.path("error").path("code").asString(null);
            String message = job.path("error").path("message").asString(null);
            IncidentStatus result = switch (status) {
                case "done" -> IncidentStatus.DONE;
                case "cancelled" -> cancelRequests.contains(id) ? IncidentStatus.CANCELLED : IncidentStatus.FAILED;
                default -> IncidentStatus.FAILED;
            };
            update(id, i -> i.finished(result, status, code, message, job.toString()));
            if (result == IncidentStatus.DONE) {
                buildReport(id);
            }
        } catch (RuntimeException e) {
            log.warn("운영 진단 실패: incidentId={}", id, e);
            update(id, i -> i.finished(cancelRequests.contains(id) ? IncidentStatus.CANCELLED : IncidentStatus.FAILED,
                    i.getAgentStatus(), "backend_error", e.getMessage(), null));
        } finally {
            cancelRequests.remove(id);
            closeSession(sessionId);
        }
    }

    private void buildReport(UUID id) {
        try {
            ReportResponse report = buildReportFor(id, false);
            Incident i = incidents.findById(id).orElseThrow(IncidentNotFoundException::new);
            // 받은 함으로 바로(튜닝 대기). 알림은 deliverIncident가 DBA에게 보낸다
            review.deliverIncident(report.summary().reportId(), title(i), i.getRequestedBy());
        } catch (RuntimeException e) {
            log.warn("운영 진단 보고서 생성 실패(다시 만들기 API로 재시도): incidentId={}", id, e);
        }
    }

    /** 조회 오류는 연속 3번까지 다시 시도. 사용자 취소 → 에이전트 취소 후 끝날 때까지(최대 30초) 기다림 */
    private JsonNode await(UUID id, String agentId) {
        Instant deadline = Instant.now().plus(timeout);
        Instant cancelDeadline = null;
        String last = null;
        int errors = 0;
        while (true) {
            JsonNode job;
            try {
                job = agent.get(agentId);
                errors = 0;
            } catch (RestClientException e) {
                if (++errors >= MAX_POLL_ERRORS) {
                    throw new IllegalStateException("Monitoring 결과 조회가 %d번 연속 실패했습니다".formatted(errors), e);
                }
                sleep();
                continue;
            }
            String status = job == null ? null : job.path("status").asString(null);
            if (status != null && TERMINAL.contains(status)) {
                return job;
            }
            if (status != null && !status.equals(last)) {
                update(id, i -> i.agentStatus(status));
                last = status;
            }
            if (cancelDeadline != null) {
                if (Instant.now().isAfter(cancelDeadline)) {
                    throw new IllegalStateException("취소 요청 후 " + CANCEL_GRACE.toSeconds() + "초 안에 멈추지 않았습니다");
                }
            } else if (cancelRequests.contains(id)) {
                agent.cancel(agentId);
                cancelDeadline = Instant.now().plus(CANCEL_GRACE);
            } else if (Instant.now().isAfter(deadline)) {
                agent.cancel(agentId);
                throw new IllegalStateException("운영 진단이 %d초 안에 끝나지 않았습니다".formatted(timeout.toSeconds()));
            }
            sleep();
        }
    }

    private void update(UUID id, java.util.function.Consumer<Incident> change) {
        incidents.findById(id).ifPresent(i -> {
            change.accept(i);
            incidents.save(i);
        });
    }

    /** 요청 본문(api-spec 3.1). 토큰은 tool_session에만 넣고 로그에 남기지 않는다 */
    private Map<String, Object> body(UUID id, JsonNode alert, ToolSessionCreatedResponse session) {
        Map<String, Object> target = new LinkedHashMap<>();
        target.put("target_id", session.target().targetId());
        target.put("environment", session.target().environment());
        target.put("allow_explain_analyze", session.target().allowExplainAnalyze());
        Map<String, Object> toolSession = new LinkedHashMap<>();
        toolSession.put("mcp_url", session.mcpUrl());
        toolSession.put("token", session.token());
        toolSession.put("target", target);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("mode", "incident");
        body.put("target_id", session.target().targetId());
        body.put("alert", jsonMapper.convertValue(alert, Map.class));
        body.put("options", Map.of("language", "ko"));
        body.put("client_ref", id.toString());
        body.put("tool_session", toolSession);
        return body;
    }

    /** 사용자 입력 경보. 보고서 entry.alert에도 같은 값을 쓴다 */
    private JsonNode alert(String symptom, String sql, String severity) {
        Map<String, Object> alert = new LinkedHashMap<>();
        alert.put("source", "user");
        alert.put("text", symptom);
        if (sql != null) {
            alert.put("sql", sql);
        }
        if (severity != null) {
            alert.put("severity", severity);
        }
        return jsonMapper.valueToTree(alert);
    }

    private void closeSession(String sessionId) {
        try {
            toolSessions.close(sessionId);
        } catch (RuntimeException e) {
            log.warn("도구 세션 종료 실패(만료 시각에 끝남): id={}", sessionId, e);
        }
    }

    private void sleep() {
        try {
            Thread.sleep(pollInterval);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("운영 진단 결과를 기다리다 중단되었습니다", e);
        }
    }

    /** 받은 함 보고서 제목: 장애 요약 첫 줄. 사용자 신고는 따옴표 값을 가린다(자동 감지 요약에는 SQL이 없음) */
    static String title(Incident i) {
        String first = i.getSymptom().strip().lines().findFirst().orElse("");
        return i.auto() ? "[자동 감지] " + first : "[장애 신고] " + SqlMasker.literals(first);
    }

    private static String rulesLabel(List<String> rules) {
        return String.join(", ", rules);
    }

    /** 감지 요약(관측 사실만, SQL 없음). 알림 본문 길이 안에서 */
    private static String summaryForAlert(String summary) {
        return summary.length() > 400 ? summary.substring(0, 400) + "…" : summary;
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s;
    }
}
