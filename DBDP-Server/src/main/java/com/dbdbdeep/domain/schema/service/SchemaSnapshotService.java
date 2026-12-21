package com.dbdbdeep.domain.schema.service;

import com.dbdbdeep.domain.schema.dto.SchemaCatalog;
import com.dbdbdeep.domain.schema.dto.SchemaSnapshotResponse;
import com.dbdbdeep.domain.schema.dto.SchemaSnapshotResponse.TableSummary;
import com.dbdbdeep.domain.schema.dto.SchemaSummary;
import com.dbdbdeep.domain.schema.dto.TableInfo;
import com.dbdbdeep.domain.schema.entity.SchemaSnapshot;
import com.dbdbdeep.domain.schema.exception.SchemaNotFoundException;
import com.dbdbdeep.domain.schema.repository.SchemaSnapshotRepository;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.schema.dto.ColumnInfo;
import com.dbdbdeep.domain.schema.dto.IndexInfo;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.HexFormat;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/** 스키마 수집 → 새 버전 저장, 최신 스냅샷 조회. connectionId가 null이면 설정 파일의 기본 대상 DB */
@Service
public class SchemaSnapshotService {

    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    private static final String DEFAULT_SCHEMA = "public";

    private final SchemaCollector collector;
    private final TargetDataSourceRegistry dataSources;
    private final DbConnectionRepository connections;
    private final SchemaSnapshotRepository repository;
    private final JsonMapper jsonMapper;
    private final TransactionTemplate tx;
    /** 버전 번호(최대값 + 1)가 겹치지 않게 저장만 한 번에 하나씩. 서버 1대 기준이고, 겹치면 DB 유니크 제약이 막는다 */
    private final ReentrantLock saveLock = new ReentrantLock();
    /** 연결별로 진행 중인 실시간 수집. 같은 연결에 동시에 요청이 오면 수집을 한 번만 하고 결과를 나눠 쓴다 */
    private final ConcurrentHashMap<String, CompletableFuture<LiveSchema>> inFlight = new ConcurrentHashMap<>();

    /** 방금 수집한 스키마와, 그 구조에 해당하는 스냅샷(버전) */
    public record LiveSchema(SchemaSnapshot snapshot, SchemaCatalog catalog) {
    }

    /** 의존성 주입 */
    public SchemaSnapshotService(SchemaCollector collector, TargetDataSourceRegistry dataSources,
                                 DbConnectionRepository connections,
                                 SchemaSnapshotRepository repository,
                                 JsonMapper jsonMapper, PlatformTransactionManager transactionManager) {
        this.collector = collector;
        this.dataSources = dataSources;
        this.connections = connections;
        this.repository = repository;
        this.jsonMapper = jsonMapper;
        this.tx = new TransactionTemplate(transactionManager);
    }

    /** 대상 DB에서 수집해 새 버전으로 저장. 수집은 앱 DB 트랜잭션 밖에서 한다 */
    public SchemaSnapshotResponse sync(UUID connectionId) {
        SchemaCatalog catalog = collector.collect(dataSources.resolve(connectionId));
        String json = jsonMapper.writeValueAsString(catalog);
        saveLock.lock();
        try {
            SchemaSnapshot saved = tx.execute(s -> {
                int next = repository.findLatest(connectionId).map(v -> v.getVersion() + 1).orElse(1);
                return repository.saveAndFlush(
                        SchemaSnapshot.of(connectionId, next, catalog.serverVersion(), catalog.tables().size(), json));
            });
            return response(saved, catalog);
        } finally {
            saveLock.unlock();
        }
    }

    /**
     * 대상 DB를 지금 수집하고, 구조가 최신 스냅샷과 다를 때만 새 버전으로 저장한다(없으면 v1).
     * 구조가 같으면 기존 버전을 그대로 쓰므로 버전(Rewrite의 schema_revision)은 DDL이 바뀔 때만 오른다.
     * 행 수·크기·통계처럼 매번 바뀌는 값은 비교하지 않는다. 수집 실패는 그대로 던진다.
     */
    public LiveSchema refreshIfChanged(UUID connectionId) {
        String key = String.valueOf(connectionId);
        CompletableFuture<LiveSchema> mine = new CompletableFuture<>();
        CompletableFuture<LiveSchema> running = inFlight.putIfAbsent(key, mine);
        if (running != null) {
            try {
                return running.join();
            } catch (CompletionException e) {
                throw e.getCause() instanceof RuntimeException r ? r : e;
            }
        }
        try {
            LiveSchema result = collectAndSaveIfChanged(connectionId);
            mine.complete(result);
            return result;
        } catch (RuntimeException e) {
            mine.completeExceptionally(e);
            throw e;
        } finally {
            inFlight.remove(key, mine);
        }
    }

    private LiveSchema collectAndSaveIfChanged(UUID connectionId) {
        SchemaCatalog catalog = collector.collect(dataSources.resolve(connectionId));
        String hash = structureHash(catalog);
        saveLock.lock();
        try {
            SchemaSnapshot snapshot = tx.execute(s -> {
                Optional<SchemaSnapshot> latest = repository.findLatest(connectionId);
                if (latest.isPresent() && hash.equals(structureHash(catalog(latest.get())))) {
                    return latest.get();
                }
                int next = latest.map(v -> v.getVersion() + 1).orElse(1);
                return repository.saveAndFlush(SchemaSnapshot.of(connectionId, next, catalog.serverVersion(),
                        catalog.tables().size(), jsonMapper.writeValueAsString(catalog)));
            });
            return new LiveSchema(snapshot, catalog);
        } finally {
            saveLock.unlock();
        }
    }

    /** 구조만의 해시: 테이블·컬럼(이름, 타입, NULL, 기본값)·PK·UNIQUE·FK·제약 정의(CHECK 포함)·인덱스 정의. 통계·크기·설명은 뺀다 */
    static String structureHash(SchemaCatalog catalog) {
        StringBuilder b = new StringBuilder();
        catalog.tables().stream()
                .sorted(Comparator.comparing(TableInfo::schema).thenComparing(TableInfo::name))
                .forEach(t -> {
                    b.append("T|").append(t.schema()).append('.').append(t.name()).append('\n');
                    for (ColumnInfo c : nullSafe(t.columns())) {
                        b.append("C|").append(c.name()).append('|').append(c.type()).append('|')
                                .append(c.nullable()).append('|').append(c.defaultValue()).append('\n');
                    }
                    b.append("P|").append(t.primaryKey()).append('\n');
                    nullSafe(t.uniqueKeys()).stream().map(String::valueOf).sorted()
                            .forEach(u -> b.append("U|").append(u).append('\n'));
                    nullSafe(t.foreignKeys()).stream()
                            .map(f -> f.name() + "|" + f.columns() + "|" + f.refSchema() + "." + f.refTable() + "|" + f.refColumns())
                            .sorted().forEach(f -> b.append("F|").append(f).append('\n'));
                    if (t.constraintDefinitions() != null) {
                        b.append("D|").append('\n');
                        t.constraintDefinitions().stream().sorted()
                                .forEach(definition -> b.append("D|").append(definition).append('\n'));
                    }
                    nullSafe(t.indexes()).stream().map(IndexInfo::definition).map(String::valueOf).sorted()
                            .forEach(i -> b.append("I|").append(i).append('\n'));
                });
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(b.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static <T> List<T> nullSafe(List<T> list) {
        return list == null ? List.of() : list;
    }

    /** 최신 스냅샷 요약 */
    public SchemaSnapshotResponse latest(UUID connectionId) {
        requireConnection(connectionId);
        SchemaSnapshot snapshot = repository.findLatest(connectionId).orElseThrow(SchemaNotFoundException::snapshot);
        return response(snapshot, catalog(snapshot));
    }

    /** 최신 스냅샷의 테이블 1개. schema를 비우면 public을 먼저, 없으면 같은 이름의 첫 테이블 */
    public TableInfo table(UUID connectionId, String name, String schema) {
        requireConnection(connectionId);
        SchemaCatalog catalog = latestCatalog(connectionId).orElseThrow(SchemaNotFoundException::snapshot);
        Optional<TableInfo> found = schema != null && !schema.isBlank()
                ? catalog.find(schema, name)
                : catalog.find(DEFAULT_SCHEMA, name).or(() -> catalog.find(null, name));
        return found.orElseThrow(() -> SchemaNotFoundException.table(name));
    }

    /** 최신 스냅샷의 버전·수집 시각(없으면 빈 값). ERD 맵 요약에 쓴다 */
    public Optional<SchemaSnapshot> latestSnapshot(UUID connectionId) {
        return repository.findLatest(connectionId);
    }

    /** 최신 스냅샷 전체(없으면 빈 값). 분석 파이프라인이 schemaSummary를 만들 때 쓴다 */
    public Optional<SchemaCatalog> latestCatalog(UUID connectionId) {
        return repository.findLatest(connectionId).map(this::catalog);
    }

    /**
     * AI 요청용 요약: 최신 스냅샷에서 주어진 테이블만 고른다(public 우선). 스냅샷이 없으면 빈 값.
     * 실행계획의 이름에는 스키마가 없어 이름으로 찾는다.
     */
    public Optional<SchemaSummary> summaryFor(UUID connectionId, Collection<String> tableNames) {
        return repository.findLatest(connectionId).map(snapshot -> {
            SchemaCatalog catalog = catalog(snapshot);
            List<TableInfo> tables = new ArrayList<>();
            List<String> missing = new ArrayList<>();
            for (String name : tableNames) {
                catalog.find(DEFAULT_SCHEMA, name).or(() -> catalog.find(null, name))
                        .ifPresentOrElse(tables::add, () -> missing.add(name));
            }
            return new SchemaSummary(snapshot.getVersion(), seoul(snapshot.getCollectedAt()),
                    List.copyOf(tables), List.copyOf(missing));
        });
    }

    /** 등록한 연결이면 있는지 확인(없는 연결을 스냅샷 없음 404와 구분) */
    private void requireConnection(UUID connectionId) {
        if (connectionId != null && !connections.existsById(connectionId)) {
            throw new ConnectionNotFoundException();
        }
    }

    private SchemaCatalog catalog(SchemaSnapshot snapshot) {
        return jsonMapper.readValue(snapshot.getSnapshotJson(), SchemaCatalog.class);
    }

    private SchemaSnapshotResponse response(SchemaSnapshot snapshot, SchemaCatalog catalog) {
        return new SchemaSnapshotResponse(snapshot.getVersion(), seoul(snapshot.getCollectedAt()),
                snapshot.getServerVersion(), snapshot.getTableCount(),
                catalog.tables().stream()
                        .sorted(Comparator.comparing(TableInfo::schema).thenComparing(TableInfo::name))
                        .map(TableSummary::from).toList());
    }

    private static OffsetDateTime seoul(Instant instant) {
        return instant == null ? null : OffsetDateTime.ofInstant(instant, SEOUL);
    }
}
