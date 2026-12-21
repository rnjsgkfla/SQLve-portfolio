package com.dbdbdeep.domain.history.service;

import static com.dbdbdeep.domain.history.dto.HistoryResponses.NOT_COLLECTED;
import static com.dbdbdeep.domain.history.dto.HistoryResponses.NO_MATCH;
import static com.dbdbdeep.domain.history.dto.HistoryResponses.OK;

import com.dbdbdeep.domain.analysis.exception.InvalidParameterException;
import com.dbdbdeep.domain.history.dto.HistoryRequest;
import com.dbdbdeep.domain.history.dto.HistoryResponses.Activity;
import com.dbdbdeep.domain.history.dto.HistoryResponses.ActivityBucket;
import com.dbdbdeep.domain.history.dto.HistoryResponses.Blocker;
import com.dbdbdeep.domain.history.dto.HistoryResponses.Bucket;
import com.dbdbdeep.domain.history.dto.HistoryResponses.Coverage;
import com.dbdbdeep.domain.history.dto.HistoryResponses.Execution;
import com.dbdbdeep.domain.history.dto.HistoryResponses.Latest;
import com.dbdbdeep.domain.history.dto.HistoryResponses.LockEpisode;
import com.dbdbdeep.domain.history.dto.HistoryResponses.LockWaits;
import com.dbdbdeep.domain.history.dto.HistoryResponses.QueryHistory;
import com.dbdbdeep.domain.history.dto.HistoryResponses.Range;
import com.dbdbdeep.domain.history.dto.HistoryResponses.TableHistory;
import com.dbdbdeep.domain.history.dto.HistoryResponses.TableQueries;
import com.dbdbdeep.domain.history.dto.HistoryResponses.TableQuery;
import com.dbdbdeep.domain.history.dto.HistoryResponses.TablesHistory;
import com.dbdbdeep.domain.history.service.HistoryReader.ExecutionRow;
import com.dbdbdeep.domain.history.service.HistoryReader.LockRow;
import com.dbdbdeep.domain.history.service.HistoryReader.Recorded;
import com.dbdbdeep.domain.history.service.HistoryReader.TableRef;
import com.dbdbdeep.domain.history.service.HistoryReader.TableRow;
import com.dbdbdeep.domain.history.service.QueryStatementStore.Statement;
import com.dbdbdeep.domain.targetdb.service.SqlFingerprint;
import com.dbdbdeep.domain.targetdb.service.SqlTables;
import com.dbdbdeep.domain.toolsession.entity.ToolSession;
import com.dbdbdeep.domain.toolsession.entity.ToolSessionPurpose;
import com.dbdbdeep.domain.toolsession.exception.InvalidToolSessionException;
import com.dbdbdeep.domain.toolsession.exception.ToolSessionNotFoundException;
import com.dbdbdeep.domain.toolsession.service.ToolSessionService;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Query Check 이력 조회(#159, MCP 도구용 내부 API). 범위는 도구 세션이 정한다: 세션의 대상 연결과 점검 SQL로만 조회하고,
 * MCP나 에이전트가 다른 연결·다른 쿼리를 고를 수 없다. 이 세션의 이력 결과에 나온 queryId는 쿼리 기준으로 더 볼 수 있다(#164). 응답은 구간 합계와 상위 N개로 크기를 제한한다.
 */
@Service
public class HistoryQueryService {

    /** 조회 구간 상한(수집 보관 기간과 같다) */
    static final Duration MAX_RANGE = Duration.ofDays(7);
    static final Duration DEFAULT_RANGE = Duration.ofHours(24);
    /** 묶음 크기 후보(분). 묶음이 MAX_BUCKETS개를 넘지 않는 가장 작은 것 */
    static final int[] BUCKET_MINUTES = {1, 5, 10, 15, 30, 60, 120, 180, 360, 720};
    static final int MAX_BUCKETS = 60;
    /** 상위 N개 */
    static final int TOP = 10;
    /** 점검 SQL에서 보는 테이블 수 상한 */
    static final int MAX_TABLES = 10;
    /** 같은 세션의 락 대기 표본이 이보다 떨어지면 다른 대기로 본다(수집 간격 15초) */
    static final Duration EPISODE_GAP = Duration.ofSeconds(45);
    /**
     * 테이블 수집은 값이 바뀐 테이블과 매시 첫 수집만 저장한다. 그 시각 값은 직전 행이고, 직전 행이 이보다 오래됐으면
     * 그동안 수집이 멈췄던 것으로 보고 비운다
     */
    static final Duration TABLE_STALE = Duration.ofMinutes(65);
    private static final Set<String> WRITES = Set.of("insert", "update", "delete", "merge", "truncate", "copy");
    private static final Set<String> DDL = Set.of("alter", "create", "drop", "vacuum", "reindex", "cluster", "lock",
            "analyze", "refresh", "comment", "grant", "revoke");

    private final ToolSessionService sessions;
    private final HistoryReader reader;
    private final QueryStatementStore statements;
    private final JsonMapper jsonMapper;
    private final Clock clock;

    @Autowired
    public HistoryQueryService(ToolSessionService sessions, HistoryReader reader, QueryStatementStore statements,
                               JsonMapper jsonMapper) {
        this(sessions, reader, statements, jsonMapper, Clock.systemUTC());
    }

    HistoryQueryService(ToolSessionService sessions, HistoryReader reader, QueryStatementStore statements,
                        JsonMapper jsonMapper, Clock clock) {
        this.sessions = sessions;
        this.reader = reader;
        this.statements = statements;
        this.jsonMapper = jsonMapper;
        this.clock = clock;
    }

    /**
     * 쿼리 기준: 점검 SQL과 같은 문장의 실행 추이와 락 대기. queryId를 주면 이 세션의 이력 결과에 나온 그 쿼리(#164)를 본다.
     * 범위가 한 단계씩 넓어지지 않도록 queryId로 조회한 결과의 queryId는 기억하지 않는다
     */
    public QueryHistory query(HistoryRequest request) {
        ToolSession session = session(request.token());
        Long asked = request.queryId();
        if (asked != null && !session.wasShown(asked)) {
            throw new InvalidParameterException("이 세션의 이력 결과에 나온 queryId만 조회할 수 있습니다.");
        }
        Window w = window(request);
        Range range = new Range(w.from, w.to, w.bucketMinutes);
        Optional<UUID> connectionId = connection(session);
        if (connectionId.isEmpty()) {
            return new QueryHistory(NOT_COLLECTED,
                    "이 대상은 등록된 연결이 아니라 이력을 모으지 않습니다.", range, null, List.of(), null, null, null,
                    null, null, null);
        }
        UUID c = connectionId.get();
        Coverage coverage = new Coverage(reader.sampledMinutes(c, w.from, w.to), w.minutes());
        Optional<String> fingerprint = asked == null
                ? SqlFingerprint.of(session.getCheck().sql())
                : Optional.ofNullable(statements.find(c, List.of(asked)).get(asked)).map(Statement::fingerprint);
        Map<Long, Instant> watched = fingerprint.map(f -> reader.watched(c, f)).orElse(Map.of());
        Set<Long> ids = new TreeSet<>(watched.keySet());
        fingerprint.ifPresent(f -> ids.addAll(statements.idsByFingerprint(c, f)));
        if (asked != null) {
            // 지문이 없으면(문장 목록에 없음) 그 queryId 하나만 본다
            ids.add(asked);
        }
        if (ids.isEmpty()) {
            return new QueryHistory(NO_MATCH,
                    "이 문장이 대상 DB에서 실행된 기록이 없습니다(분석한 적 없거나 7일 안에 실행되지 않음).", range,
                    coverage, List.of(), null, null, null, null, null, null);
        }
        Instant watchedSince = watched.values().stream().min(Comparator.naturalOrder()).orElse(null);
        Map<Long, Statement> known = statements.find(c, ids);
        String text = Optional.ofNullable(asked).map(known::get).map(Statement::query)
                .or(() -> known.values().stream().map(Statement::query).findFirst())
                .orElseGet(() -> reader.sampleText(c, ids));
        Execution execution = execution(reader.executions(c, ids, w.from, w.to), w);
        LockWaits waited = lockWaits(c, reader.waitsOf(c, ids, w.from, w.to));
        LockWaits blocked = lockWaits(c, reader.blockedBy(c, ids, w.from, w.to));
        if (asked == null) {
            remember(session, waited, blocked);
        }
        String tracking = watchedSince == null ? "top_only" : "watched";
        String message = watchedSince == null
                ? "관심 쿼리가 아니라 지표별 상위 10개에 든 분만 실행 기록이 있습니다. 기록이 없는 분은 실행이 적었거나 상위 밖이었습니다."
                : "분석한 뒤로 실행된 분은 모두 기록합니다. 그 전에는 지표별 상위 10개에 든 분만 기록이 있습니다.";
        return new QueryHistory(OK, message, range, coverage,
                List.copyOf(ids), text, tracking, watchedSince, execution, waited, blocked);
    }

    /** 응답에 담긴(상위 N개로 자른 뒤) 락 대기의 대기 쿼리와 막은 쿼리를 세션에 기억한다(#164) */
    private static void remember(ToolSession session, LockWaits... waits) {
        List<Long> ids = new ArrayList<>();
        for (LockWaits lw : waits) {
            for (LockEpisode e : lw.top()) {
                ids.add(e.queryId());
                e.blockers().forEach(b -> ids.add(b.queryId()));
            }
        }
        session.rememberShown(ids);
    }

    /** 테이블 기준: 점검 SQL이 쓰는 테이블의 활동 추이, 락 대기, 그 테이블을 쓰는 쿼리 */
    public TablesHistory table(HistoryRequest request) {
        ToolSession session = session(request.token());
        Window w = window(request);
        Range range = new Range(w.from, w.to, w.bucketMinutes);
        List<String> sqlTables = SqlTables.of(session.getCheck().sql());
        List<String> wanted = wanted(sqlTables, request.table());
        Optional<UUID> connectionId = connection(session);
        if (connectionId.isEmpty()) {
            return new TablesHistory(NOT_COLLECTED,
                    "이 대상은 등록된 연결이 아니라 이력을 모으지 않습니다.", range, null, sqlTables, List.of(), wanted);
        }
        UUID c = connectionId.get();
        Coverage coverage = new Coverage(reader.sampledMinutes(c, w.from, w.to), w.minutes());
        Set<String> bareNames = new LinkedHashSet<>();
        wanted.forEach(name -> bareNames.add(bare(name)));
        List<TableRef> refs = reader.tables(c, bareNames, clock.instant().minus(MAX_RANGE));
        List<TableHistory> tables = new ArrayList<>();
        List<String> notFound = new ArrayList<>();
        String checked = SqlFingerprint.of(session.getCheck().sql()).orElse(null);
        for (String name : wanted) {
            List<TableRef> matched = refs.stream().filter(r -> matches(r, name)).toList();
            if (matched.isEmpty()) {
                notFound.add(name);
            }
            for (TableRef ref : matched) {
                if (tables.size() < MAX_TABLES && tables.stream().noneMatch(t -> t.table().equals(ref.name()))) {
                    TableHistory history = tableHistory(c, ref, w, checked);
                    tables.add(history);
                    remember(session, history.lockWaits());
                    session.rememberShown(history.queries().top().stream().map(TableQuery::queryId).toList());
                }
            }
        }
        return new TablesHistory(OK,
                "테이블 활동은 누적값의 구간 차이입니다. 락 대기는 15초마다 기다리던 세션의 표본입니다.", range, coverage,
                sqlTables, tables, notFound);
    }

    private TableHistory tableHistory(UUID c, TableRef ref, Window w, String checkedFingerprint) {
        Activity activity = activity(reader.tableRows(c, ref.relid(), w.from.minus(TABLE_STALE), w.to), w);
        LockWaits locks = lockWaits(c, reader.waitsOn(c, ref.name(), w.from, w.to));
        List<Statement> using = statements.using(c, List.of(ref.name(), ref.table()), w.from, 50);
        Map<Long, Recorded> recorded = reader.recorded(c, using.stream().map(Statement::queryId).toList(), w.from, w.to);
        List<TableQuery> queries = using.stream().map(s -> {
            Recorded r = recorded.get(s.queryId());
            return new TableQuery(s.queryId(), s.query(), s.command(), kind(s.command()),
                    checkedFingerprint != null && checkedFingerprint.equals(s.fingerprint()), s.firstSeen(), s.lastSeen(),
                    r == null ? null : r.calls(), r == null || r.calls() == 0 ? null : round(r.execMs() / r.calls()));
        }).sorted(Comparator.comparing((TableQuery q) -> q.recordedCalls() == null ? -1 : q.recordedCalls()).reversed()
                .thenComparing(TableQuery::lastSeen, Comparator.reverseOrder()))
                .limit(TOP).toList();
        return new TableHistory(ref.name(), activity, locks, new TableQueries(using.size(), queries));
    }

    /** 토큰의 살아 있는 query_check 세션 */
    private ToolSession session(String token) {
        ToolSession session = sessions.active(token).orElseThrow(ToolSessionNotFoundException::new);
        if (session.getPurpose() != ToolSessionPurpose.QUERY_CHECK || session.getCheck() == null) {
            throw new InvalidToolSessionException("이력 조회는 query_check 세션에서만 쓸 수 있습니다.");
        }
        return session;
    }

    /** 세션 대상이 등록 연결이면 그 ID. 설정 파일 대상은 이력을 모으지 않는다 */
    private Optional<UUID> connection(ToolSession session) {
        try {
            UUID id = UUID.fromString(session.getTargetId());
            return reader.connectionExists(id) ? Optional.of(id) : Optional.empty();
        } catch (IllegalArgumentException | NullPointerException e) {
            return Optional.empty();
        }
    }

    /** 요청한 테이블. 점검 SQL의 테이블 중 하나여야 한다(다른 테이블은 볼 수 없음) */
    private static List<String> wanted(List<String> sqlTables, String table) {
        if (table == null || table.isBlank()) {
            return sqlTables.stream().limit(MAX_TABLES).toList();
        }
        String asked = table.trim();
        for (String name : sqlTables) {
            if (name.equalsIgnoreCase(asked) || bare(name).equalsIgnoreCase(asked)) {
                return List.of(name);
            }
            // SQL에는 schema 없이 썼고, 요청은 schema.table로 한 경우
            if (asked.contains(".") && !name.contains(".") && bare(asked).equalsIgnoreCase(name)) {
                return List.of(asked);
            }
        }
        throw new InvalidParameterException("table은 점검 SQL이 쓰는 테이블 중 하나여야 합니다: " + String.join(", ", sqlTables));
    }

    private static String bare(String name) {
        return name.contains(".") ? name.substring(name.lastIndexOf('.') + 1) : name;
    }

    /** 이름이 schema.table이면 둘 다, table이면 이름만 맞춘다 */
    private static boolean matches(TableRef ref, String name) {
        if (name.contains(".")) {
            return ref.name().equals(name);
        }
        return ref.table().equals(name);
    }

    private Window window(HistoryRequest request) {
        Instant now = clock.instant();
        Instant to = request.to() == null ? now : request.to();
        Instant from = request.from() == null ? to.minus(DEFAULT_RANGE) : request.from();
        if (!from.isBefore(to)) {
            throw new InvalidParameterException("from은 to보다 앞이어야 합니다.");
        }
        if (Duration.between(from, to).compareTo(MAX_RANGE) > 0 || from.isBefore(now.minus(MAX_RANGE).minusSeconds(60))) {
            throw new InvalidParameterException("이력은 최대 7일 전까지, 구간은 최대 7일입니다.");
        }
        long minutes = Math.max(1, (Duration.between(from, to).toSeconds() + 59) / 60);
        int bucket = BUCKET_MINUTES[BUCKET_MINUTES.length - 1];
        for (int b : BUCKET_MINUTES) {
            if ((minutes + b - 1) / b <= MAX_BUCKETS) {
                bucket = b;
                break;
            }
        }
        return new Window(from, to, bucket);
    }

    private Execution execution(List<ExecutionRow> rows, Window w) {
        Map<Integer, long[]> counts = new LinkedHashMap<>();
        Map<Integer, Double> times = new LinkedHashMap<>();
        long calls = 0;
        long read = 0;
        long hit = 0;
        double total = 0;
        for (ExecutionRow r : rows) {
            int b = w.bucketOf(r.at());
            long[] v = counts.computeIfAbsent(b, k -> new long[3]);
            v[0] += r.calls();
            v[1] += r.blksRead();
            v[2] += r.blksHit();
            times.merge(b, r.execMs(), Double::sum);
            calls += r.calls();
            read += r.blksRead();
            hit += r.blksHit();
            total += r.execMs();
        }
        List<Bucket> buckets = new ArrayList<>();
        counts.forEach((b, v) -> buckets.add(new Bucket(w.startOf(b), v[0], v[0] == 0 ? null : round(times.get(b) / v[0]),
                v[1], v[2])));
        Bucket slowest = buckets.stream().filter(b -> b.meanMs() != null).max(Comparator.comparing(Bucket::meanMs)).orElse(null);
        return new Execution(calls, round(total), calls == 0 ? null : round(total / calls), read, hit, rows.size(),
                buckets, slowest);
    }

    /** 수집 행으로 묶음별 누적값 차이를 낸다. 직전 행이 없거나 오래됐거나 통계가 초기화된 묶음은 비운다 */
    static Activity activity(List<TableRow> rows, Window w) {
        long[] sum = new long[5];
        int gaps = 0;
        List<ActivityBucket> buckets = new ArrayList<>();
        for (int b = 0; b < w.count(); b++) {
            Instant start = w.startOf(b);
            Instant end = b == w.count() - 1 ? w.to : w.startOf(b + 1);
            TableRow s = at(rows, start);
            TableRow e = at(rows, end);
            if (s == null || e == null || !s.source().equals(e.source())) {
                gaps++;
                continue;
            }
            long[] d = {e.seqScan() - s.seqScan(), e.idxScan() - s.idxScan(), e.inserted() - s.inserted(),
                    e.updated() - s.updated(), e.deleted() - s.deleted()};
            if (java.util.Arrays.stream(d).anyMatch(x -> x < 0)) {
                gaps++;
                continue;
            }
            for (int i = 0; i < 5; i++) {
                sum[i] += d[i];
            }
            if (java.util.Arrays.stream(d).anyMatch(x -> x > 0)) {
                buckets.add(new ActivityBucket(start, d[0], d[1], d[2], d[3], d[4]));
            }
        }
        TableRow last = rows.isEmpty() ? null : rows.getLast();
        Latest latest = last == null ? null : new Latest(last.at(), last.deadTuples(), last.modifiedSinceAnalyze(),
                last.analyzedAt(), last.sizeBytes());
        return new Activity(sum[0], sum[1], sum[2], sum[3], sum[4], gaps, buckets, latest);
    }

    /** t 시각의 값: t 이하 마지막 행. 없거나 TABLE_STALE보다 오래됐으면 null */
    private static TableRow at(List<TableRow> rows, Instant t) {
        TableRow found = null;
        for (TableRow r : rows) {
            if (r.at().isAfter(t)) {
                break;
            }
            found = r;
        }
        if (found == null || Duration.between(found.at(), t).compareTo(TABLE_STALE) > 0) {
            return null;
        }
        return found;
    }

    /** 표본을 대기 한 번씩으로 묶어 오래 기다린 상위 N개. 문장은 쿼리 문장 목록에서 붙인다 */
    private LockWaits lockWaits(UUID connectionId, List<LockRow> rows) {
        List<Episode> episodes = episodes(rows);
        List<Episode> top = episodes.stream().sorted(Comparator.comparingDouble(Episode::maxWaitMs).reversed())
                .limit(TOP).toList();
        Set<Long> ids = new HashSet<>();
        for (Episode e : top) {
            if (e.queryId != null) {
                ids.add(e.queryId);
            }
            e.blockers.values().forEach(b -> {
                if (b.queryId != null) {
                    ids.add(b.queryId);
                }
            });
        }
        Map<Long, Statement> texts = statements.find(connectionId, ids);
        double max = rows.stream().mapToDouble(LockRow::waitMs).max().orElse(0);
        return new LockWaits(rows.size(), episodes.size(), round(max), rows.size() >= HistoryReader.LOCK_ROWS,
                top.stream().map(e -> e.view(texts)).toList());
    }

    /** 같은 세션이 이어서 기다린 표본을 한 번으로 묶는다. 사이가 벌어지거나, 쿼리가 바뀌거나, 대기 시간이 줄면 새 대기 */
    List<Episode> episodes(List<LockRow> rows) {
        List<LockRow> sorted = rows.stream()
                .sorted(Comparator.comparingInt(LockRow::pid).thenComparing(LockRow::at)).toList();
        List<Episode> episodes = new ArrayList<>();
        Episode current = null;
        LockRow previous = null;
        for (LockRow r : sorted) {
            boolean next = current == null || previous.pid() != r.pid()
                    || Duration.between(previous.at(), r.at()).compareTo(EPISODE_GAP) > 0
                    || !java.util.Objects.equals(previous.queryId(), r.queryId()) || r.waitMs() < previous.waitMs();
            if (next) {
                current = new Episode(r);
                episodes.add(current);
            }
            current.add(r, parseBlockers(r.blockers()));
            previous = r;
        }
        return episodes;
    }

    private List<BlockerRow> parseBlockers(String json) {
        if (json == null || json.isBlank()) {
            return List.of();
        }
        try {
            List<BlockerRow> list = new ArrayList<>();
            for (JsonNode b : jsonMapper.readTree(json)) {
                String q = b.path("queryId").asString(null);
                Long queryId = q == null || q.isBlank() ? null : Long.valueOf(q);
                list.add(new BlockerRow(b.path("pid").isNumber() ? b.path("pid").asInt() : null, queryId,
                        b.path("username").asString(null), b.path("state").asString(null),
                        b.path("xactMs").isNumber() ? b.path("xactMs").asLong() : null));
            }
            return list;
        } catch (RuntimeException e) {
            return List.of();
        }
    }

    private static String kind(String command) {
        if (command == null || command.isEmpty()) {
            return "other";
        }
        if (command.equals("select") || command.equals("with")) {
            return "read";
        }
        if (WRITES.contains(command)) {
            return "write";
        }
        return DDL.contains(command) ? "ddl" : "other";
    }

    private static double round(double v) {
        return Math.round(v * 1000.0) / 1000.0;
    }

    /** 조회 구간과 묶음 */
    record Window(Instant from, Instant to, int bucketMinutes) {
        int minutes() {
            return (int) Math.max(1, Duration.between(from, to).toMinutes());
        }

        int count() {
            long seconds = Duration.between(from, to).toSeconds();
            long size = bucketMinutes * 60L;
            return (int) Math.max(1, (seconds + size - 1) / size);
        }

        int bucketOf(Instant at) {
            long index = Duration.between(from, at).toSeconds() / (bucketMinutes * 60L);
            return (int) Math.min(Math.max(index, 0), count() - 1);
        }

        Instant startOf(int bucket) {
            return from.plusSeconds(bucket * bucketMinutes * 60L);
        }
    }

    record BlockerRow(Integer pid, Long queryId, String username, String state, Long xactMs) {
    }

    /** 대기 한 번 */
    static final class Episode {
        private final LockRow first;
        private LockRow last;
        private Long queryId;
        private int samples;
        private double maxWaitMs;
        private final Set<String> modes = new LinkedHashSet<>();
        /** (pid, queryId) → 막은 세션(마지막 상태, 가장 긴 트랜잭션 시간) */
        private final Map<String, BlockerRow> blockers = new LinkedHashMap<>();

        Episode(LockRow first) {
            this.first = first;
            this.queryId = first.queryId();
        }

        void add(LockRow r, Collection<BlockerRow> seen) {
            last = r;
            samples++;
            maxWaitMs = Math.max(maxWaitMs, r.waitMs());
            modes.add(r.lockMode());
            for (BlockerRow b : seen) {
                String key = b.pid() + "/" + b.queryId();
                BlockerRow before = blockers.get(key);
                Long xact = before == null ? b.xactMs()
                        : b.xactMs() == null ? before.xactMs()
                        : before.xactMs() == null ? b.xactMs() : Math.max(before.xactMs(), b.xactMs());
                blockers.put(key, new BlockerRow(b.pid(), b.queryId(), b.username(), b.state(), xact));
            }
        }

        public double maxWaitMs() {
            return maxWaitMs;
        }

        LockEpisode view(Map<Long, Statement> texts) {
            Instant start = first.at().minusMillis((long) first.waitMs());
            String relation = first.relation() != null ? first.relation() : last.relation();
            List<Blocker> by = blockers.values().stream().map(b -> new Blocker(b.pid(), b.queryId(),
                    b.queryId() == null || !texts.containsKey(b.queryId()) ? null : texts.get(b.queryId()).query(),
                    b.username(), b.state(), b.xactMs())).toList();
            return new LockEpisode(start, last.at(), first.pid(), first.username(), queryId,
                    queryId == null || !texts.containsKey(queryId) ? null : texts.get(queryId).query(), relation,
                    first.lockType(), List.copyOf(modes), round(maxWaitMs), samples, by);
        }
    }
}
