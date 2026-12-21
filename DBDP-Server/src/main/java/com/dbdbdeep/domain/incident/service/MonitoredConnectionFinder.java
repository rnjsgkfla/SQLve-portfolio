package com.dbdbdeep.domain.incident.service;

import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.entity.DbEnvironment;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.monitoring.service.MetricTargets;
import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * 자동 감지가 보는 서버(모니터링 대상, #188)에 해당하는 등록 연결을 찾는다(#192). 자동 진단 세션을 이 연결로 발급해
 * 장애가 난 서버를 조사하게 한다.
 * <ol>
 *   <li>명시한 운영 연결이 있으면 해당 연결과 감시 서버의 주소를 확인해 선택</li>
 *   <li>기본 대상과 모니터링 대상이 같은 서버(로컬 단일 DB)면 기본 대상(connectionId null)</li>
 *   <li>접속 상태 OK인 PRODUCTION 연결 중 host:port가 같은 것</li>
 *   <li>환경 상관없이 접속 상태 OK이고 host:port가 같은 것</li>
 *   <li>없으면 빈 값(진단 생략)</li>
 * </ol>
 * host는 짧은 이름으로 맞춰 비교한다({@link MetricTargets#sameServer}). 후보가 여러 개면 가장 먼저 등록된 연결을 쓴다.
 * 접속에 실패한 연결은 자동으로 고르지 않는다(#265). 고르면 정상 연결이 있어도 매번 세션 감지와 진단을 건너뛴다.
 */
@Slf4j
@Component
public class MonitoredConnectionFinder {

    /** 찾은 대상. connectionId가 null이면 기본 대상 */
    public record Found(UUID connectionId) {
    }

    private final DbConnectionRepository connections;
    private final MetricTargets targets;

    private final UUID configuredId;

    @Autowired
    public MonitoredConnectionFinder(DbConnectionRepository connections, TargetDbProperties target,
            @Value("${incident.detection.connection-id:}") UUID configuredId) {
        this(connections, new MetricTargets(target), configuredId);
    }

    MonitoredConnectionFinder(DbConnectionRepository connections, MetricTargets targets) {
        this(connections, targets, null);
    }

    MonitoredConnectionFinder(DbConnectionRepository connections, MetricTargets targets, UUID configuredId) {
        this.configuredId = configuredId;
        this.connections = connections;
        this.targets = targets;
    }

    @EventListener(ApplicationReadyEvent.class)
    void logConfiguredTarget() {
        if (configuredId != null && find().isPresent()) {
            log.info("자동 진단 운영 연결 확인: server={}, connectionId={}", targets.monitoredServer(), configuredId);
        }
    }

    public Optional<Found> find() {
        if (configuredId != null) {
            Optional<Found> found = connections.findById(configuredId)
                    .filter(c -> c.getEnvironment() == DbEnvironment.PRODUCTION)
                    .filter(c -> MetricTargets.sameServer(MetricTargets.server(c.getHost(), c.getPort()),
                            targets.monitoredServer()))
                    .map(c -> new Found(c.getId()));
            if (found.isEmpty()) {
                log.warn("자동 진단 운영 연결 확인 실패: server={}, connectionId={}", targets.monitoredServer(), configuredId);
            }
            return found;
        }
        if (targets.single()) {
            return Optional.of(new Found(null));
        }
        String server = targets.monitoredServer();
        List<DbConnection> same = connections.findAllByOrderByNameAsc().stream()
                .filter(c -> c.getStatus() == ConnectionStatus.OK)
                .filter(c -> c.getHost() != null && MetricTargets.sameServer(MetricTargets.server(c.getHost(), c.getPort()), server))
                .toList();
        List<DbConnection> prod = same.stream().filter(c -> c.getEnvironment() == DbEnvironment.PRODUCTION).toList();
        List<DbConnection> candidates = prod.isEmpty() ? same : prod;
        if (candidates.isEmpty()) {
            return Optional.empty();
        }
        DbConnection chosen = candidates.stream()
                .min(Comparator.comparing(DbConnection::getCreatedAt, Comparator.nullsLast(Comparator.<Instant>naturalOrder())))
                .orElseThrow();
        if (candidates.size() > 1) {
            log.warn("감시 서버 {}에 해당하는 연결이 {}개라 가장 먼저 등록된 연결을 씁니다: connectionId={}",
                    server, candidates.size(), chosen.getId());
        }
        return Optional.of(new Found(chosen.getId()));
    }
}
