package com.dbdbdeep.domain.schema.service;

import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.event.ConnectionSavedEvent;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.schema.repository.SchemaSnapshotRepository;
import jakarta.annotation.PreDestroy;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * 스키마 자동 수집(#200). 연결을 등록·수정하면 커밋 뒤 비동기로 수집하고, 서버가 뜨면 스냅샷이 없는 연결을 한 번 채운다.
 * 그래서 분석 이력이 없는 연결(예: 운영 DB)도 DB 지도가 바로 보인다. 실패해도 등록은 그대로 성공이고 로그만 남긴다.
 * 같은 연결의 동시 수집은 {@link SchemaSnapshotService#refreshIfChanged}가 하나로 묶고, 구조가 같으면 새 버전을 만들지 않는다.
 */
@Component
@ConditionalOnProperty(name = "schema.auto-collect.enabled", havingValue = "true", matchIfMissing = true)
public class SchemaAutoCollector {

    private static final Logger log = LoggerFactory.getLogger(SchemaAutoCollector.class);

    private final SchemaSnapshotService snapshots;
    private final DbConnectionRepository connections;
    private final SchemaSnapshotRepository snapshotRepository;
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();

    public SchemaAutoCollector(SchemaSnapshotService snapshots, DbConnectionRepository connections,
                               SchemaSnapshotRepository snapshotRepository) {
        this.snapshots = snapshots;
        this.connections = connections;
        this.snapshotRepository = snapshotRepository;
    }

    /** 등록·수정이 커밋된 뒤. 트랜잭션 밖에서 발행돼도 수집한다 */
    @TransactionalEventListener(fallbackExecution = true)
    public void onSaved(ConnectionSavedEvent event) {
        event.connectionIds().forEach(this::submit);
    }

    /** 서버 기동 시 스냅샷이 없는 연결 채우기. 접속 테스트에 실패한 연결은 건너뛴다 */
    @EventListener(ApplicationReadyEvent.class)
    public void fillMissing() {
        List<UUID> missing = connections.findAll().stream()
                .filter(c -> c.getStatus() != ConnectionStatus.FAILED)
                .map(DbConnection::getId)
                .filter(id -> snapshotRepository.findLatest(id).isEmpty())
                .toList();
        if (!missing.isEmpty()) {
            log.info("스키마 스냅샷이 없는 연결 {}개를 수집합니다", missing.size());
        }
        missing.forEach(this::submit);
    }

    private void submit(UUID connectionId) {
        executor.submit(() -> collect(connectionId));
    }

    void collect(UUID connectionId) {
        try {
            var live = snapshots.refreshIfChanged(connectionId);
            log.info("스키마 자동 수집: connectionId={}, version={}, tables={}", connectionId,
                    live.snapshot().getVersion(), live.catalog().tables().size());
        } catch (RuntimeException e) {
            log.warn("스키마 자동 수집 실패(등록은 유지): connectionId={}, {}", connectionId, e.getMessage());
        }
    }

    @PreDestroy
    void shutdown() {
        executor.shutdownNow();
    }
}
