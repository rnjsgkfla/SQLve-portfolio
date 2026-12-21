package com.dbdbdeep.domain.history.service;

import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.global.exception.BusinessException;
import jakarta.annotation.PreDestroy;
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
 * 15초마다 락 대기 세션을 저장한다(#126). 락 대기는 몇 초 만에 풀리는 경우가 많아 1분 간격이면 대부분 놓친다.
 * 기다리는 세션이 없으면 아무것도 저장하지 않는다. LoadSampler와 같이 OK인 연결만, dashboard.sampling.enabled로 끈다
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "dashboard.sampling.enabled", havingValue = "true", matchIfMissing = true)
public class LockWaitSampler {

    private final DbConnectionRepository connections;
    private final LockWaitReader reader;
    private final LockWaitStore store;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final Set<UUID> running = ConcurrentHashMap.newKeySet();

    public LockWaitSampler(DbConnectionRepository connections, LockWaitReader reader, LockWaitStore store) {
        this.connections = connections;
        this.reader = reader;
        this.store = store;
    }

    // LoadSampler(0초)·QuerySampler(5초)와 겹치지 않게 10초부터 15초 간격
    @Scheduled(cron = "10/15 * * * * *")
    void sampleAll() {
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
            store.save(connectionId, reader.read(connectionId));
        } catch (BusinessException e) {
            log.debug("락 대기 수집 실패 connectionId={} {}", connectionId, e.getCode());
        } catch (RuntimeException e) {
            log.warn("락 대기 수집 오류 connectionId={}", connectionId, e);
        }
    }

    @PreDestroy
    void close() {
        executor.shutdownNow();
    }
}
