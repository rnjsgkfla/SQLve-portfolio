package com.dbdbdeep.domain.history.service;

import com.dbdbdeep.domain.analysis.exception.InvalidParameterException;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.dbservice.service.ServiceConnectionResolver;
import com.dbdbdeep.domain.erdmap.dto.TableInsights;
import com.dbdbdeep.domain.history.dto.HistoryResponses.Activity;
import com.dbdbdeep.domain.history.dto.HistoryResponses.ActivityBucket;
import com.dbdbdeep.domain.history.service.HistoryReader.LockRow;
import com.dbdbdeep.domain.history.service.HistoryReader.Recorded;
import com.dbdbdeep.domain.history.service.HistoryReader.TableRef;
import com.dbdbdeep.domain.history.service.QueryStatementStore.Statement;
import com.dbdbdeep.domain.schema.dto.TableInfo;
import com.dbdbdeep.domain.schema.service.SchemaSnapshotService;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * ERD 병목맵 선택 테이블 카드(#231). 지도는 스테이징 실행계획이지만, 이 지표는 운영 연결에서 모은 표본
 * (query_sample·query_statement·table_sample·lock_wait_sample)으로 최근 24시간을 본다. 대상 DB에는 붙지 않는다
 */
@Slf4j
@Service
public class TableInsightService {

    static final Duration WINDOW = Duration.ofHours(24);
    static final Duration LIVE = Duration.ofMinutes(1);
    private static final String DEFAULT_SCHEMA = "public";

    private final DbConnectionRepository connections;
    private final ServiceConnectionResolver serviceConnections;
    private final HistoryReader reader;
    private final HistoryQueryService history;
    private final QueryStatementStore statements;
    private final SchemaSnapshotService schemas;
    private final JdbcTemplate appDb;
    private final Clock clock;
    private final double seqScanRatio;
    private final long seqScanMin;
    private final double deadRatio;
    private final long deadMin;

    @org.springframework.beans.factory.annotation.Autowired
    public TableInsightService(DbConnectionRepository connections, ServiceConnectionResolver serviceConnections,
                               HistoryReader reader, HistoryQueryService history, QueryStatementStore statements,
                               SchemaSnapshotService schemas, JdbcTemplate appDb,
                               @Value("${erd.insights.seq-scan-ratio:0.5}") double seqScanRatio,
                               @Value("${erd.insights.seq-scan-min:100}") long seqScanMin,
                               @Value("${erd.insights.dead-ratio:0.2}") double deadRatio,
                               @Value("${erd.insights.dead-min:1000}") long deadMin) {
        this(connections, serviceConnections, reader, history, statements, schemas, appDb, Clock.systemUTC(),
                seqScanRatio, seqScanMin, deadRatio, deadMin);
    }

    TableInsightService(DbConnectionRepository connections, ServiceConnectionResolver serviceConnections,
                        HistoryReader reader, HistoryQueryService history, QueryStatementStore statements,
                        SchemaSnapshotService schemas, JdbcTemplate appDb, Clock clock,
                        double seqScanRatio, long seqScanMin, double deadRatio, long deadMin) {
        this.connections = connections;
        this.serviceConnections = serviceConnections;
        this.reader = reader;
        this.history = history;
        this.statements = statements;
        this.schemas = schemas;
        this.appDb = appDb;
        this.clock = clock;
        this.seqScanRatio = seqScanRatio;
        this.seqScanMin = seqScanMin;
        this.deadRatio = deadRatio;
        this.deadMin = deadMin;
    }

    /** databaseId는 서비스 id 또는 연결 id. 연결 id면 그 연결이 속한 서비스의 운영 연결을 읽는다 */
    public TableInsights insights(UUID databaseId, String tableName) {
        if (tableName == null || tableName.isBlank()) {
            throw new InvalidParameterException("table이 비었습니다.");
        }
        UUID c = monitoring(databaseId);
        String name = tableName.strip();
        String table = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1) : name;
        Instant to = clock.instant();
        Instant from = to.minus(WINDOW);
        List<TableRef> refs = reader.tables(c, List.of(table), from.minus(Duration.ofDays(7)));
        String schema = name.contains(".") ? name.substring(0, name.lastIndexOf('.')) : schemaOf(refs);
        // 스키마 없는 이름은 ERD 노드 id(실행계획 Relation Name). 문장에도 스키마 없이 썼을 수 있어 함께 찾는다
        boolean bareToo = DEFAULT_SCHEMA.equals(schema) || !name.contains(".");
        String qualified = schema + "." + table;
        Optional<TableRef> ref = refs.stream().filter(r -> r.schema().equals(schema)).findFirst();

        Activity activity = ref.map(r -> HistoryQueryService.activity(
                reader.tableRows(c, r.relid(), from.minus(HistoryQueryService.TABLE_STALE), to),
                new HistoryQueryService.Window(from, to, 60))).orElse(null);
        List<LockRow> waits = reader.waitsOn(c, qualified, from, to);
        TableInsights.LockWaits lockWaits = lockWaits(waits);
        TableInsights.SeqScan seqScan = activity == null ? null : seqScan(activity, from, to);
        TableInsights.DeadTuples dead = activity == null || activity.latest() == null ? null
                : deadTuples(activity.latest().deadTuples(), liveRows(c, databaseId, table, schema));
        TableInsights.LoadShare load = loadShare(c, qualified, table, bareToo, from, to);

        List<String> badges = new ArrayList<>();
        Instant live = to.minus(LIVE);
        if (waits.stream().anyMatch(w -> !w.at().isBefore(live))) {
            badges.add("LOCK_WAITING");
        }
        if (seqScan != null && seqScan.ratio() != null && seqScan.ratio() >= seqScanRatio && seqScan.seqScans() >= seqScanMin) {
            badges.add("SEQ_SCAN_HEAVY");
        }
        if (dead != null && dead.ratio() != null && dead.ratio() >= deadRatio && dead.count() >= deadMin) {
            badges.add("NEEDS_VACUUM");
        }
        Instant analyzed = activity == null || activity.latest() == null ? null : activity.latest().analyzedAt();
        return new TableInsights(qualified, c.toString(), (int) WINDOW.toHours(), from, to, badges, analyzed, load,
                seqScan, lockWaits, dead);
    }

    private UUID monitoring(UUID databaseId) {
        Optional<DbConnection> connection = connections.findById(databaseId);
        UUID serviceId = connection.map(DbConnection::getServiceId).orElse(databaseId);
        UUID c = serviceConnections.forMonitoring(serviceId);
        if (c == null || !reader.connectionExists(c)) {
            throw new ConnectionNotFoundException();
        }
        return c;
    }

    /** 이 테이블을 쓰는 문장(스키마를 쓴 이름·안 쓴 이름)의 실행 시간 ÷ 합계 행(query_id 0) */
    /**
     * 스키마 없이 온 이름의 스키마. ERD 지도 이름 규칙(같은 이름이면 public)과 맞춘다:
     * public에 있으면 public, 없고 한 스키마에만 있으면 그 스키마, 못 정하면 public
     */
    static String schemaOf(List<TableRef> refs) {
        if (refs.stream().anyMatch(r -> DEFAULT_SCHEMA.equals(r.schema()))) {
            return DEFAULT_SCHEMA;
        }
        List<String> schemas = refs.stream().map(TableRef::schema).distinct().toList();
        return schemas.size() == 1 ? schemas.getFirst() : DEFAULT_SCHEMA;
    }

    private TableInsights.LoadShare loadShare(UUID c, String qualified, String table, boolean bareToo, Instant from, Instant to) {
        List<String> names = bareToo ? List.of(qualified, table) : List.of(qualified);
        List<Long> ids = statements.using(c, names, from, 5_000).stream().map(Statement::queryId).toList();
        Double total = appDb.queryForObject("""
                select sum(exec_ms)::float8 from query_sample
                 where connection_id = ? and query_id = 0 and sampled_at >= ? and sampled_at < ?""",
                Double.class, c, Timestamp.from(from), Timestamp.from(to));
        if (total == null || total <= 0) {
            return null;
        }
        double used = ids.isEmpty() ? 0 : reader.recorded(c, ids, from, to).values().stream()
                .mapToDouble(Recorded::execMs).sum();
        return new TableInsights.LoadShare(round(Math.min(1.0, used / total), 4), round(used, 1), round(total, 1));
    }

    static TableInsights.SeqScan seqScan(Activity a, Instant from, Instant to) {
        Map<Instant, ActivityBucket> byStart = new HashMap<>();
        a.buckets().forEach(b -> byStart.put(b.start(), b));
        List<TableInsights.Point> points = new ArrayList<>();
        for (Instant t = from; t.isBefore(to); t = t.plus(1, ChronoUnit.HOURS)) {
            ActivityBucket b = byStart.get(t);
            points.add(new TableInsights.Point(t, b == null ? null : ratio(b.seqScan(), b.idxScan())));
        }
        return new TableInsights.SeqScan(ratio(a.seqScan(), a.idxScan()), a.seqScan(), a.idxScan(), points);
    }

    private TableInsights.LockWaits lockWaits(List<LockRow> rows) {
        List<HistoryQueryService.Episode> episodes = history.episodes(rows);
        return new TableInsights.LockWaits(episodes.size(),
                round(episodes.stream().mapToDouble(HistoryQueryService.Episode::maxWaitMs).sum(), 1));
    }

    static TableInsights.DeadTuples deadTuples(long dead, Long live) {
        if (live == null || live < 0 || live + dead == 0) {
            return new TableInsights.DeadTuples(dead, null);
        }
        return new TableInsights.DeadTuples(dead, round((double) dead / (live + dead), 4));
    }

    /** 살아 있는 행 수: 운영 연결 스냅샷 → 요청한 연결(스테이징) 스냅샷. 없으면 null */
    private Long liveRows(UUID c, UUID requested, String table, String schema) {
        for (UUID id : List.of(c, serviceConnections.forAnalysis(requested))) {
            try {
                Optional<TableInfo> info = schemas.latestCatalog(id).flatMap(cat -> cat.find(schema, table));
                if (info.isPresent()) {
                    return info.get().liveRows() != null ? info.get().liveRows() : info.get().rowEstimate();
                }
            } catch (RuntimeException e) {
                log.debug("스냅샷에서 행 수를 읽지 못함: connectionId={}", id, e);
            }
        }
        return null;
    }

    private static Double ratio(long seq, long idx) {
        return seq + idx == 0 ? null : round((double) seq / (seq + idx), 4);
    }

    private static double round(double v, int digits) {
        double f = Math.pow(10, digits);
        return Math.round(v * f) / f;
    }
}
