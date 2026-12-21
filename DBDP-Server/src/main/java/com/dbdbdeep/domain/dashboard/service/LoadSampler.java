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
 * 1분마다 연결별 누적 카운터를 저장한다. 마지막 접속 테스트가 성공한(OK) 연결만 대상이고, 통계 뷰만 읽는다.
 * 끄려면 dashboard.sampling.enabled=false
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "dashboard.sampling.enabled", havingValue = "true", matchIfMissing = true)
public class LoadSampler {

    /** load_sample 보관 기간. 대시보드는 24시간만 읽지만 Query check 이력(#125)을 위해 7일 남긴다 */
    static final Duration KEEP = Duration.ofDays(7);

    private final DbConnectionRepository connections;
    private final LoadCounterReader reader;
    private final LoadSampleStore store;
    /** 접속이 느린 연결이 다른 연결의 수집을 막지 않게 따로 돌리고, 이전 수집이 안 끝났으면 건너뛴다 */
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final Set<UUID> running = ConcurrentHashMap.newKeySet();

    public LoadSampler(DbConnectionRepository connections, LoadCounterReader reader, LoadSampleStore store) {
        this.connections = connections;
        this.reader = reader;
        this.store = store;
    }

    // 정각에 재야 두 시점의 가운데가 늘 한 분의 가운데에 놓여 분마다 한 점씩 채워진다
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
            store.save(connectionId, reader.readSample(connectionId));
        } catch (BusinessException e) {
            // 확장이 없거나 접속하지 못하면 그 시점은 비운다
            log.debug("부하 수집 실패 connectionId={} {}", connectionId, e.getCode());
        } catch (RuntimeException e) {
            log.warn("부하 수집 오류 connectionId={}", connectionId, e);
        }
    }

    @PreDestroy
    void close() {
        executor.shutdownNow();
    }
}
