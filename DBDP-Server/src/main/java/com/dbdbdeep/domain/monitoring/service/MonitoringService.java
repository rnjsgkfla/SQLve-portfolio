package com.dbdbdeep.domain.monitoring.service;

import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.exception.AnalysisNotFoundException;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.monitoring.client.PrometheusClient;
import com.dbdbdeep.domain.monitoring.dto.ResourcePoint;
import com.dbdbdeep.domain.monitoring.dto.ResourceSeries;
import com.dbdbdeep.domain.monitoring.dto.ResourcesResponse;
import com.dbdbdeep.domain.monitoring.exception.InvalidMonitoringRangeException;
import com.dbdbdeep.domain.monitoring.exception.MonitoringNotCollectedException;
import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** 대상 DB(기본 대상)의 CPU·메모리·접속 수 시계열 */
@Service
public class MonitoringService {

    static final Duration MAX_RANGE = Duration.ofDays(1);
    static final Duration MIN_STEP = Duration.ofSeconds(5);
    /** Prometheus의 한 번 조회 최대 점 수(11000)보다 작게 */
    static final long MAX_POINTS = 2000;
    /** 분석 구간 앞뒤로 더 보여 줄 시간 */
    static final Duration ANALYSIS_MARGIN = Duration.ofMinutes(1);
    private static final Pattern DURATION = Pattern.compile("(\\d+)([smhd])");

    private final PrometheusClient prometheus;
    private final AnalysisRequestRepository analyses;
    private final DbConnectionRepository connections;
    private final MetricTargets targets;
    private final int scrapeSeconds;
    private final Double cpuLimitCores;
    private final Double memoryLimitBytes;
    private final Clock clock;

    @Autowired
    public MonitoringService(PrometheusClient prometheus, AnalysisRequestRepository analyses,
                             DbConnectionRepository connections, TargetDbProperties properties) {
        this(prometheus, analyses, connections, properties, Clock.systemUTC());
    }

    MonitoringService(PrometheusClient prometheus, AnalysisRequestRepository analyses,
                      DbConnectionRepository connections, TargetDbProperties properties, Clock clock) {
        this.prometheus = prometheus;
        this.analyses = analyses;
        this.connections = connections;
        this.targets = new MetricTargets(properties);
        this.scrapeSeconds = properties.metrics() == null ? 15 : properties.metrics().scrapeSeconds();
        this.cpuLimitCores = properties.metrics() == null ? null : properties.metrics().cpuLimitCores();
        this.memoryLimitBytes = properties.metrics() == null || properties.metrics().memoryLimit() == null ? null
                : Double.valueOf(properties.metrics().memoryLimit().toBytes());
        this.clock = clock;
    }

    /** 지금부터 range 전까지 */
    public ResourcesResponse recent(String range, String step) {
        return recent(range, step, null);
    }

    /**
     * 지금부터 range 전까지. connectionId를 주면 그 연결의 서버(수집 대상이어야 함), 없으면 모니터링 대상(운영) 서버의 지표
     */
    public ResourcesResponse recent(String range, String step, UUID connectionId) {
        String server = connectionId == null ? targets.monitoredServer() : requireCollected(connectionId);
        Duration r = parse(range, "range");
        if (r.compareTo(MAX_RANGE) > 0) {
            throw new InvalidMonitoringRangeException("range는 최대 1d입니다.");
        }
        Instant to = clock.instant();
        return query(to.minus(r), to, step == null ? null : parse(step, "step"), targets.label(server));
    }

    /** 분석이 실행된 구간(생성~종료, 진행 중이면 지금) 앞뒤 1분. 분석이 실측한 서버(연결, 없으면 기본 대상)의 지표 */
    @Transactional(readOnly = true)
    public ResourcesResponse forAnalysis(UUID analysisId) {
        AnalysisRequest analysis = analyses.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        Instant now = clock.instant();
        Instant end = analysis.isActive() ? now : analysis.getUpdatedAt().plus(ANALYSIS_MARGIN);
        Instant from = analysis.getCreatedAt().minus(ANALYSIS_MARGIN);
        return query(from, end.isAfter(now) ? now : end, null, targets.label(analysisServer(analysis)));
    }

    /**
     * Prometheus는 기본 대상(스테이징)과 모니터링 대상(운영) 서버만 수집한다. 등록한 연결의 host:port가 둘 중 하나여야 한다.
     * 이름이 다르면 같은 서버여도 다른 서버로 본다(별칭 해석은 하지 않음).
     *
     * @return 연결의 서버(host:port)
     */
    private String requireCollected(UUID connectionId) {
        DbConnection c = connections.findById(connectionId).orElseThrow(ConnectionNotFoundException::new);
        String server = MetricTargets.server(c.getHost(), c.getPort());
        if (!targets.collected(server)) {
            throw new MonitoringNotCollectedException();
        }
        return server;
    }

    /** 분석이 실측한 서버. 연결로 요청했고 그 서버를 수집하면 그 서버, 아니면 기본 대상 */
    private String analysisServer(AnalysisRequest analysis) {
        if (analysis.getConnectionId() == null) {
            return targets.defaultServer();
        }
        return connections.findById(analysis.getConnectionId())
                .map(c -> MetricTargets.server(c.getHost(), c.getPort()))
                .filter(targets::collected)
                .orElse(targets.defaultServer());
    }

    /** jdbc:postgresql://host:port/db → host:port. 형식이 다르면 빈 문자열(모든 연결이 404) */
    public static String server(String jdbcUrl) {
        return MetricTargets.server(jdbcUrl);
    }

    /** target이 있으면 그 대상의 시계열만(#188), 없으면 수집한 전부를 합친다 */
    private ResourcesResponse query(Instant from, Instant to, Duration step, String target) {
        Duration span = Duration.between(from, to);
        Duration minStep = Duration.ofSeconds(Math.max(MIN_STEP.toSeconds(),
                (span.toSeconds() + MAX_POINTS - 1) / MAX_POINTS));
        Duration s = step == null ? Duration.ofSeconds(Math.max(minStep.toSeconds(), scrapeSeconds)) : step;
        if (s.compareTo(minStep) < 0) {
            throw new InvalidMonitoringRangeException("step이 너무 작습니다. 이 구간에서는 " + minStep.toSeconds() + "s 이상이어야 합니다.");
        }
        // rate 창은 수집 주기의 4배 이상이어야 점이 비지 않는다
        String rateWindow = Math.max(s.toSeconds(), 4L * scrapeSeconds) + "s";
        List<ResourceSeries> series = Arrays.stream(ResourceMetric.values())
                .map(m -> new ResourceSeries(m.key(), m.unit(),
                        prometheus.queryRange(m.promql(rateWindow, target), from, to, s), capacity(m, from, to, s, target)))
                .toList();
        return new ResourcesResponse(from, to, s.toSeconds(), series);
    }

    /** 100% 기준. CPU·메모리는 설정값, 접속 수는 대상 DB의 max_connections(구간 마지막 값) */
    private Double capacity(ResourceMetric m, Instant from, Instant to, Duration step, String target) {
        return switch (m) {
            case CPU -> cpuLimitCores;
            case MEMORY -> memoryLimitBytes;
            case CONNECTIONS -> {
                List<ResourcePoint> points = prometheus.queryRange(ResourceMetric.maxConnections(target), from, to, step);
                yield points.isEmpty() ? null : Double.valueOf(points.getLast().value());
            }
            case DISK_READ -> null;
        };
    }

    /** 30s, 15m, 1h, 1d 형식 */
    static Duration parse(String value, String name) {
        Matcher m = value == null ? null : DURATION.matcher(value.trim());
        if (m == null || !m.matches()) {
            throw new InvalidMonitoringRangeException(name + "는 30s, 15m, 1h, 1d 형식이어야 합니다.");
        }
        long n = Long.parseLong(m.group(1));
        Duration d = switch (m.group(2)) {
            case "s" -> Duration.ofSeconds(n);
            case "m" -> Duration.ofMinutes(n);
            case "h" -> Duration.ofHours(n);
            default -> Duration.ofDays(n);
        };
        if (d.isZero()) {
            throw new InvalidMonitoringRangeException(name + "는 0보다 커야 합니다.");
        }
        return d;
    }
}
