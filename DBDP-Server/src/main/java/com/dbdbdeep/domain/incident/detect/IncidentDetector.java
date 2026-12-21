package com.dbdbdeep.domain.incident.detect;

import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.dashboard.service.SessionAnomalies;
import com.dbdbdeep.domain.incident.entity.Incident;
import com.dbdbdeep.domain.incident.service.IncidentService;
import com.dbdbdeep.domain.incident.service.MonitoredConnectionFinder;
import com.dbdbdeep.domain.monitoring.client.PrometheusClient;
import com.dbdbdeep.domain.monitoring.dto.ResourcePoint;
import com.dbdbdeep.domain.monitoring.exception.MonitoringUnavailableException;
import com.dbdbdeep.domain.monitoring.service.MetricTargets;
import com.dbdbdeep.domain.monitoring.service.ResourceMetric;
import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 장애 자동 감지(#109). 매분 30초에 기본 대상 DB를 본다.
 * <ul>
 *   <li>자원: Prometheus(CPU·메모리·접속 수)가 감지 창 내내 기준 이상</li>
 *   <li>세션: 대상 DB의 락 대기·방치 트랜잭션·슬로우 쿼리. 자동 진단과 같은 연결로 읽는다({@link MonitoredConnectionFinder}:
 *       주소는 짧은 이름으로 비교하고, 같은 서버에 여러 연결이 있으면 운영 연결을 쓴다)</li>
 * </ul>
 * 하나라도 걸리면 진행 중인 자동 장애가 없을 때 장애를 열고 Monitoring을 바로 부른다(상한은 IncidentService).
 * 열려 있으면 갱신만 하고, quietMinutes 동안 아무것도 걸리지 않으면 회복으로 닫는다.
 * 끄려면 incident.detection.enabled=false
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "incident.detection.enabled", havingValue = "true", matchIfMissing = true)
public class IncidentDetector {

    /** 장애를 열 때 증거로 남기는 지표 구간 */
    static final Duration EVIDENCE_RANGE = Duration.ofMinutes(10);

    private final IncidentDetectionProperties props;
    private final PrometheusClient prometheus;
    private final TargetDbProperties target;
    private final MonitoredConnectionFinder monitored;
    private final SessionAnomalies sessions;
    private final IncidentService incidents;
    private final JsonMapper json;
    private final Clock clock;
    private final Instant startedAt;
    private final String collectedServer;
    /** 모니터링 대상 시계열의 target 라벨. 수집 서버가 하나면 null */
    private final String targetLabel;

    /** 직전까지 슬로우 쿼리가 기준 이상이었던 연속 분 수 */
    private int slowStreak;
    /** 진행 중인 장애에서 이상이 없었던 연속 분 수 */
    private int quiet;

    @Autowired
    public IncidentDetector(IncidentDetectionProperties props, PrometheusClient prometheus, TargetDbProperties target,
                            MonitoredConnectionFinder monitored, SessionAnomalies sessions, IncidentService incidents,
                            JsonMapper json) {
        this(props, prometheus, target, monitored, sessions, incidents, json, Clock.systemUTC());
    }

    IncidentDetector(IncidentDetectionProperties props, PrometheusClient prometheus, TargetDbProperties target,
                     DbConnectionRepository connections, SessionAnomalies sessions, IncidentService incidents,
                     JsonMapper json, Clock clock) {
        this(props, prometheus, target, new MonitoredConnectionFinder(connections, target, null), sessions, incidents,
                json, clock);
    }

    IncidentDetector(IncidentDetectionProperties props, PrometheusClient prometheus, TargetDbProperties target,
                     MonitoredConnectionFinder monitored, SessionAnomalies sessions, IncidentService incidents,
                     JsonMapper json, Clock clock) {
        this.props = props;
        this.prometheus = prometheus;
        this.target = target;
        this.monitored = monitored;
        this.sessions = sessions;
        this.incidents = incidents;
        this.json = json;
        this.clock = clock;
        this.startedAt = clock.instant();
        // 장애 감지는 모니터링 대상(운영) 서버를 본다(#188). 설정이 없으면 기본 대상과 같다
        MetricTargets targets = new MetricTargets(target);
        this.collectedServer = targets.monitoredServer();
        this.targetLabel = targets.label(collectedServer);
    }

    @Scheduled(cron = "30 * * * * *")
    void tick() {
        if (!props.enabled()) {
            return;
        }
        try {
            detect(clock.instant());
        } catch (RuntimeException e) {
            log.warn("장애 자동 감지 오류", e);
        }
    }

    synchronized void detect(Instant now) {
        if (now.isBefore(startedAt.plus(props.startupGrace()))) {
            return;
        }
        List<Firing> firings = new ArrayList<>(resources(now));
        SessionAnomalies.Snapshot snapshot = sessionSnapshot();
        if (snapshot != null) {
            firings.addAll(snapshot.firings());
        }

        Optional<Incident> open = incidents.openAuto();
        if (firings.isEmpty()) {
            if (open.isPresent() && ++quiet >= props.quietMinutes()) {
                incidents.resolve(open.get().getId(), now);
                quiet = 0;
            }
            return;
        }
        quiet = 0;
        List<String> rules = firings.stream().map(f -> f.rule().name()).toList();
        String severity = firings.stream().anyMatch(Firing::critical) ? "critical" : "warning";
        if (open.isPresent()) {
            incidents.stillFiring(open.get().getId(), rules, severity, now);
            return;
        }
        String database = snapshot == null ? null : (String) snapshot.evidence().get("database");
        JsonNode alert = DetectedAlert.build(json, firings, collectedServer, database, now, now,
                target.metrics() == null ? null : target.metrics().prometheusUrl());
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("detected_at", now.toString());
        evidence.put("firings", firings.stream().map(f -> Map.of("rule", f.rule().name(), "severity", f.severity(),
                "summary", f.summary(), "value", f.value())).toList());
        evidence.put("metrics", metricsEvidence(now));
        evidence.put("sessions", snapshot == null ? null : snapshot.evidence());
        String summary = firings.stream().map(Firing::summary).collect(Collectors.joining("; "));
        incidents.openDetected(summary.length() > 4000 ? summary.substring(0, 4000) : summary, severity, rules,
                alert, json.valueToTree(evidence), now, props.cooldown());
    }

    /** 감지 창 내내 기준 이상인 자원 규칙. Prometheus가 없거나 실패하면 빈 목록 */
    List<Firing> resources(Instant now) {
        if (!prometheus.configured()) {
            return List.of();
        }
        int sustain = Math.max(1, props.sustainMinutes());
        Instant from = now.minus(Duration.ofMinutes(sustain - 1L));
        Duration step = Duration.ofMinutes(1);
        String rate = rateWindow();
        try {
            String cpu = ResourceMetric.CPU.promql(rate, targetLabel);
            String memory = ResourceMetric.MEMORY.promql(rate, targetLabel);
            String conn = ResourceMetric.CONNECTIONS.promql(rate, targetLabel);
            TargetDbProperties.Metrics m = target.metrics();
            Double cpuLimit = m == null ? null : m.cpuLimitCores();
            Double memoryLimit = m == null || m.memoryLimit() == null ? null : (double) m.memoryLimit().toBytes();
            List<ResourcePoint> max = prometheus.queryRange(ResourceMetric.maxConnections(targetLabel), now, now, step);
            return ResourceRules.evaluate(props,
                    cpuLimit == null ? List.of() : prometheus.queryRange(cpu, from, now, step), cpuLimit,
                    memoryLimit == null ? List.of() : prometheus.queryRange(memory, from, now, step), memoryLimit,
                    prometheus.queryRange(conn, from, now, step), max.isEmpty() ? null : max.getLast().value(),
                    sustain, new ResourceRules.Exprs(cpu, memory, conn));
        } catch (MonitoringUnavailableException e) {
            log.debug("Prometheus 조회 실패로 자원 감지를 건너뜁니다: {}", e.getMessage());
            return List.of();
        }
    }

    /**
     * 자동 진단과 같은 연결로 감시 서버의 세션을 읽는다. 감지와 진단이 다른 연결을 고르면 스테이징의 락으로 장애를 열고
     * 운영을 진단할 수 있다. 연결이 없거나 실패하면 null
     */
    private SessionAnomalies.Snapshot sessionSnapshot() {
        Optional<MonitoredConnectionFinder.Found> found = collectedServer.isEmpty() ? Optional.empty() : monitored.find();
        if (found.isEmpty()) {
            slowStreak = 0;
            return null;
        }
        try {
            SessionAnomalies.Snapshot s = sessions.read(found.get().connectionId(), props, slowStreak);
            slowStreak = s.slowQueries() >= props.slowCount() ? slowStreak + 1 : 0;
            return s;
        } catch (RuntimeException e) {
            log.debug("세션 조회 실패로 세션 감지를 건너뜁니다: {}", e.getMessage());
            slowStreak = 0;
            return null;
        }
    }

    /** 장애를 연 순간의 지표 10분(30초 간격). 실패하면 null */
    private Map<String, Object> metricsEvidence(Instant now) {
        if (!prometheus.configured()) {
            return null;
        }
        Map<String, Object> out = new LinkedHashMap<>();
        String rate = rateWindow();
        for (ResourceMetric m : ResourceMetric.values()) {
            try {
                out.put(m.key(), prometheus.queryRange(m.promql(rate, targetLabel), now.minus(EVIDENCE_RANGE), now,
                        Duration.ofSeconds(30)));
            } catch (MonitoringUnavailableException e) {
                out.put(m.key(), null);
            }
        }
        return out;
    }

    private String rateWindow() {
        int scrape = target.metrics() == null ? 15 : target.metrics().scrapeSeconds();
        return Math.max(60, 4L * scrape) + "s";
    }
}
