package com.dbdbdeep.domain.incident.service;

import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.incident.entity.Incident;
import com.dbdbdeep.domain.incident.repository.IncidentRepository;
import com.dbdbdeep.domain.monitoring.service.MetricTargets;
import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import com.dbdbdeep.domain.toolsession.service.TargetConnectionResolver;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * 대상 DB 서버에 자동 감지 장애가 열려 있는지(#146, #148). 장애 중에는 실측(EXPLAIN ANALYZE)이나 Rewrite 결과 비교처럼
 * 쿼리를 다시 실행하지 않는다. 느린 쿼리를 한 번 더 돌려 부하를 키우고 측정값도 부풀리기 때문이다(#109, 12-02 실측).
 *
 * <p>자동 감지는 감시 서버(모니터링 대상, #188 이후 운영)만 본다. 그래서 그 서버와 host:port가 같은 대상일 때만
 * 해당한다(IncidentDetector와 같은 기준, #192). 기본 대상(스테이징)은 감시 서버와 같은 서버일 때(로컬 단일 DB)만
 * 해당한다. 조회에 실패하면 막지 않는다.
 */
@Slf4j
@Component
public class OpenIncidentGuard {

    private final IncidentRepository incidents;
    private final DbConnectionRepository connections;
    private final MetricTargets targets;

    @Autowired
    public OpenIncidentGuard(IncidentRepository incidents, DbConnectionRepository connections, TargetDbProperties target) {
        this.incidents = incidents;
        this.connections = connections;
        this.targets = new MetricTargets(target);
    }

    OpenIncidentGuard(IncidentRepository incidents, DbConnectionRepository connections, MetricTargets targets) {
        this.incidents = incidents;
        this.connections = connections;
        this.targets = targets;
    }

    /** 분석 대상(등록 연결 id, null이면 기본 대상)에 자동 장애가 열려 있는지 */
    public boolean openFor(UUID connectionId) {
        try {
            if (connectionId == null) {
                return targets.single() && autoOpen();
            }
            return connections.findById(connectionId).map(c -> sameServer(c.getHost(), c.getPort())).orElse(false)
                    && autoOpen();
        } catch (RuntimeException e) {
            log.warn("장애 진행 여부를 확인하지 못했습니다: connectionId={}", connectionId, e);
            return false;
        }
    }

    /** 도구 세션 대상(기본 대상 id 또는 연결 id)과 그 접속 host:port에 자동 장애가 열려 있는지 */
    public boolean openFor(String targetId, String host, int port) {
        try {
            if (TargetConnectionResolver.DEFAULT_TARGET_ID.equals(targetId)) {
                return targets.single() && autoOpen();
            }
            return sameServer(host, port) && autoOpen();
        } catch (RuntimeException e) {
            log.warn("장애 진행 여부를 확인하지 못했습니다: target={}", targetId, e);
            return false;
        }
    }

    private boolean autoOpen() {
        return incidents.existsBySourceAndResolvedAtIsNull(Incident.SOURCE_AUTO);
    }

    private boolean sameServer(String host, int port) {
        return host != null && MetricTargets.sameServer(MetricTargets.server(host, port), targets.monitoredServer());
    }
}
