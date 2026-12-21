package com.dbdbdeep.domain.history.service;

import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.history.service.TableCounterReader.TableCounter;
import com.dbdbdeep.domain.history.service.TableCounterReader.Values;
import com.dbdbdeep.global.exception.BusinessException;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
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
 * 1분마다 테이블별 카운터를 읽어 직전과 값이 바뀐 테이블만 저장한다(#126). 대부분의 분에는 대부분의 테이블이 그대로라
 * 모두 저장하면 연결당 7일에 약 300만 행이 된다. 매시 첫 수집, 재시작 뒤 첫 수집, source가 바뀐 때(서버 재시작,
 * pg_stat_reset()으로 DB 통계 초기화)는 모두 저장해서 조회할 때 기준값이 7일 보관 안에 늘 있게 한다. 행이 없는 분은 직전 값
 * 그대로로 보고, 추이는 구간 차이로 계산한다. pg_stat_reset_single_table_counters()처럼 테이블 하나만 초기화하면 source로
 * 못 알아챌 수 있어, 조회할 때 누적값이 줄어든 구간은 끊고 다시 시작한다.
 * LoadSampler와 같이 OK인 연결만, dashboard.sampling.enabled로 끈다
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "dashboard.sampling.enabled", havingValue = "true", matchIfMissing = true)
public class TableSampler {

    /** 이 간격마다 바뀌지 않은 테이블도 모두 저장한다 */
    static final Duration FULL_EVERY = Duration.ofHours(1);

    private final DbConnectionRepository connections;
    private final TableCounterReader reader;
    private final TableSampleStore store;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final Set<UUID> running = ConcurrentHashMap.newKeySet();
    /** 연결별 직전 수집: 모두 저장한 시각과 테이블별 값 */
    private final Map<UUID, Previous> previous = new ConcurrentHashMap<>();

    record Previous(Instant fullAt, String source, Map<Long, Values> values) {
    }

    public TableSampler(DbConnectionRepository connections, TableCounterReader reader, TableSampleStore store) {
        this.connections = connections;
        this.reader = reader;
        this.store = store;
    }

    // LoadSampler(0초)·QuerySampler(5초)·락 대기(10초부터 15초 간격)와 겹치지 않게 20초
    @Scheduled(cron = "20 * * * * *")
    void sampleAll() {
        List<DbConnection> all = connections.findAll();
        previous.keySet().retainAll(all.stream().map(DbConnection::getId).toList());
        for (DbConnection c : all) {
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
            List<TableCounter> now = reader.read(connectionId);
            if (now.isEmpty()) {
                return;
            }
            Previous before = previous.get(connectionId);
            boolean full = before == null || !before.source().equals(now.getFirst().source())
                    || Duration.between(before.fullAt(), now.getFirst().at()).compareTo(FULL_EVERY) >= 0;
            store.save(connectionId, changed(before, now, full));
            Map<Long, Values> values = new HashMap<>();
            now.forEach(t -> values.put(t.relid(), t.values()));
            previous.put(connectionId, new Previous(full ? now.getFirst().at() : before.fullAt(), now.getFirst().source(), values));
        } catch (BusinessException e) {
            log.debug("테이블 이력 수집 실패 connectionId={} {}", connectionId, e.getCode());
        } catch (RuntimeException e) {
            log.warn("테이블 이력 수집 오류 connectionId={}", connectionId, e);
        }
    }

    /** 저장할 테이블: full이면 모두, 아니면 직전에 없었거나 값이 바뀐 테이블 */
    static List<TableCounter> changed(Previous before, List<TableCounter> now, boolean full) {
        if (full || before == null) {
            return now;
        }
        return now.stream().filter(t -> !t.values().equals(before.values().get(t.relid()))).toList();
    }

    @PreDestroy
    void close() {
        executor.shutdownNow();
    }
}
