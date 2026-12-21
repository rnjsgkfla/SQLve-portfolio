package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.global.exception.BusinessException;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * 1분마다 연결별 세션 상태를 저장한다(#178). 대시보드 활성 세션 표와 같은 읽기(오래 실행 중·락 대기·방치된 트랜잭션)다.
 * 튄 구간을 골랐을 때 그 시각의 표를 보여 주는 데 쓴다. 끄려면 dashboard.sampling.enabled=false
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "dashboard.sampling.enabled", havingValue = "true", matchIfMissing = true)
public class SessionSnapshotSampler {

    /** 다른 1분 수집과 같이 7일 */
    static final Duration KEEP = Duration.ofDays(7);

    private final DbConnectionRepository connections;
    private final CurrentSessionReader reader;
    private final SessionSnapshotStore store;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final Set<UUID> running = ConcurrentHashMap.newKeySet();

    public SessionSnapshotSampler(DbConnectionRepository connections, CurrentSessionReader reader,
                                  SessionSnapshotStore store) {
        this.connections = connections;
        this.reader = reader;
        this.store = store;
    }

    @Scheduled(cron = "0 * * * * *")
    void sampleAll() {
        store.deleteBefore(Instant.now().minus(KEEP));
        for (DbConnection c : connections.findAll()) {
            if (c.getStatus() == ConnectionStatus.OK && running.add(c.getId())) {
                executor.submit(() -> {
                    try {
                        sample(c.getId());
                    } finally {
                        running.remove(c.getId());
                    }
                });
            }
        }
    }

    void sample(UUID connectionId) {
        try {
            store.save(connectionId, Instant.now(), reader.read(connectionId));
        } catch (BusinessException e) {
            log.debug("세션 스냅샷 실패 connectionId={} {}", connectionId, e.getCode());
        } catch (RuntimeException e) {
            log.warn("세션 스냅샷 오류 connectionId={}", connectionId, e);
        }
    }

    @PreDestroy
    void close() {
        executor.shutdownNow();
    }
}
