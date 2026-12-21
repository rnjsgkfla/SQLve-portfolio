package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.analysis.service.SqlRefStore;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.dashboard.dto.ResponsePoints;
import com.dbdbdeep.domain.dashboard.dto.TopQueries;
import com.dbdbdeep.domain.dashboard.exception.InvalidRangeException;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

/** 1분 쿼리 표본(query_sample)으로 만드는 산점도·상위 쿼리(#85) */
@Service
public class QueryPerformanceService {

    static final Duration MAX_RANGE = Duration.ofHours(24);
    static final Duration BASELINE = Duration.ofMinutes(30);
    static final double WARN = 1.5;
    static final double CRITICAL = 2.5;
    static final int QUERY_TEXT_LIMIT = 500;
    private static final Pattern BIND = Pattern.compile("\\$\\d");

    private final QuerySampleStore samples;
    private final DbConnectionRepository connections;
    private final SqlRefStore sqlRefs;
    private final QueryExampleStore examples;
    private final SqlDisplayMasking masking;

    public QueryPerformanceService(QuerySampleStore samples, DbConnectionRepository connections, SqlRefStore sqlRefs,
                                   QueryExampleStore examples, SqlDisplayMasking masking) {
        this.samples = samples;
        this.connections = connections;
        this.sqlRefs = sqlRefs;
        this.examples = examples;
        this.masking = masking;
    }

    /** 분석 요청용 참조와 그 참조가 가리키는 문장 전체(화면 가림 적용). 분석할 수 없으면 둘 다 null(#193) */
    record QueryRef(String sqlRef, String maskedSql) {
        static final QueryRef NONE = new QueryRef(null, null);
    }

    public ResponsePoints responsePoints(UUID connectionId, String range, String step) {
        Duration r = range(range);
        step(step);
        exists(connectionId);
        Instant to = Instant.now().truncatedTo(ChronoUnit.MINUTES);
        Instant from = to.minus(r);
        return points(samples.between(connectionId, from.minus(BASELINE), to), from, to, refs(connectionId));
    }

    public TopQueries top(UUID connectionId, String range, int limit) {
        Duration r = range(range);
        if (limit < 1 || limit > 50) {
            throw new InvalidRangeException("limit은 1~50이다");
        }
        exists(connectionId);
        Instant to = Instant.now().truncatedTo(ChronoUnit.MINUTES);
        Instant from = to.minus(r);
        return top(samples.between(connectionId, from, to), from, to, limit, refs(connectionId));
    }

    /** @param deltas from - 30분부터의 표본. 앞 30분은 평소 값에만 쓴다 */
    static ResponsePoints points(List<QueryDelta> deltas, Instant from, Instant to, Function<QueryDelta, QueryRef> refs) {
        List<QueryDelta> inRange = deltas.stream().filter(d -> d.at().isAfter(from) && !d.at().isAfter(to)).toList();
        Double average = average(inRange.stream().filter(d -> d.queryId() == QueryDelta.TOTAL).toList());
        Map<Key, List<QueryDelta>> byKey = new HashMap<>();
        deltas.stream().filter(d -> d.queryId() != QueryDelta.TOTAL).forEach(d -> byKey.computeIfAbsent(Key.of(d), k -> new ArrayList<>()).add(d));
        Map<Key, QueryRef> refCache = new HashMap<>();
        List<ResponsePoints.Point> points = new ArrayList<>();
        for (QueryDelta d : inRange) {
            if (d.queryId() == QueryDelta.TOTAL || d.calls() <= 0) {
                continue;
            }
            List<QueryDelta> same = byKey.get(Key.of(d));
            Double usual = average(same.stream().filter(p -> !p.at().isBefore(d.at().minus(BASELINE)) && p.at().isBefore(d.at())).toList());
            if (usual == null) {
                usual = average(same.stream().filter(p -> p.at().isAfter(from) && !p.at().isAfter(to)).toList());
            }
            double ms = d.execMs() / d.calls();
            QueryRef ref = refCache.computeIfAbsent(Key.of(d), k -> refs.apply(d));
            points.add(new ResponsePoints.Point(d.at(), "DONE", ms, d.calls(), Long.toUnsignedString(d.queryId()), d.username(),
                    oneLine(d.query()), tone(ms, usual), ref.sqlRef(), ref.maskedSql()));
        }
        points.sort(Comparator.comparing(ResponsePoints.Point::at).thenComparing(ResponsePoints.Point::ms));
        Double max = points.stream().map(ResponsePoints.Point::ms).max(Double::compare).orElse(null);
        return new ResponsePoints(from, to, 60, average, max, points);
    }

    static TopQueries top(List<QueryDelta> deltas, Instant from, Instant to, int limit, Function<QueryDelta, QueryRef> refs) {
        Map<Key, List<QueryDelta>> byKey = new LinkedHashMap<>();
        deltas.stream().filter(d -> d.queryId() != QueryDelta.TOTAL && d.calls() > 0)
                .forEach(d -> byKey.computeIfAbsent(Key.of(d), k -> new ArrayList<>()).add(d));
        return new TopQueries(from, to, byKey.values().stream().map(list -> {
                    QueryDelta last = list.getLast();
                    long calls = list.stream().mapToLong(QueryDelta::calls).sum();
                    double exec = list.stream().mapToDouble(QueryDelta::execMs).sum();
                    double max = list.stream().mapToDouble(d -> d.execMs() / d.calls()).max().orElse(0);
                    return new TopQueries.Item(Long.toUnsignedString(last.queryId()), last.username(), oneLine(last.query()),
                            exec / calls, max, calls, null, null);
                })
                .sorted(Comparator.comparingDouble(TopQueries.Item::avgMs).reversed())
                .limit(limit)
                .map(i -> {
                    QueryRef ref = refs.apply(byKey.get(new Key(Long.parseUnsignedLong(i.queryId()), i.user())).getLast());
                    return new TopQueries.Item(i.queryId(), i.user(), i.query(), i.avgMs(), i.maxMs(), i.calls(),
                            ref.sqlRef(), ref.maskedSql());
                })
                .toList());
    }

    static String tone(double ms, Double usual) {
        if (usual == null || usual <= 0) {
            return "normal";
        }
        return ms > usual * CRITICAL ? "critical" : ms > usual * WARN ? "warn" : "normal";
    }

    /** 파라미터($n)가 없고 잘리지 않은 SELECT만 분석할 수 있다 */
    static boolean analyzable(String query) {
        if (query == null || query.length() >= QUERY_TEXT_LIMIT || BIND.matcher(query).find()) {
            return false;
        }
        String head = query.stripLeading().toLowerCase(Locale.ROOT);
        return head.startsWith("select") || head.startsWith("with");
    }

    static Duration range(String range) {
        try {
            String v = range.trim().toLowerCase(Locale.ROOT);
            long n = Long.parseLong(v.substring(0, v.length() - 1));
            Duration d = switch (v.charAt(v.length() - 1)) {
                case 'm' -> Duration.ofMinutes(n);
                case 'h' -> Duration.ofHours(n);
                default -> throw new IllegalArgumentException();
            };
            if (d.compareTo(Duration.ofMinutes(1)) < 0 || d.compareTo(MAX_RANGE) > 0) {
                throw new IllegalArgumentException();
            }
            return d;
        } catch (RuntimeException e) {
            throw new InvalidRangeException("range는 1m~24h(예: 30m, 1h)이다");
        }
    }

    private static void step(String step) {
        if (!"1m".equalsIgnoreCase(step.trim())) {
            throw new InvalidRangeException("step은 1m만 지원한다(표본이 1분 단위)");
        }
    }

    private void exists(UUID connectionId) {
        if (!connections.existsById(connectionId)) {
            throw new ConnectionNotFoundException();
        }
    }

    private Function<QueryDelta, QueryRef> refs(UUID connectionId) {
        return refs(examples.find(connectionId), sql -> sqlRefs.issue(connectionId, sql), masking::sql);
    }

    /**
     * 문장이 그대로 분석 가능하면 그 문장, 아니면($n·잘림) 수집해 둔 실제 문장 예시로 참조를 만든다(#136). 둘 다 없으면 NONE.
     * 참조와 함께 같은 문장 전체를 가려 돌려준다. 목록용 query는 한 줄·80자로 잘려 SQL 입력 화면에 쓸 수 없다(#193)
     */
    static Function<QueryDelta, QueryRef> refs(Map<Long, String> examples, Function<String, String> issue,
                                               Function<String, String> mask) {
        return d -> {
            String sql = analyzable(d.query()) ? d.query() : examples.get(d.queryId());
            return analyzable(sql) ? new QueryRef(issue.apply(sql), mask.apply(sql)) : QueryRef.NONE;
        };
    }

    private static String oneLine(String query) {
        return query == null ? null : DashboardFormat.oneLine(query);
    }

    private static Double average(List<QueryDelta> deltas) {
        long calls = deltas.stream().mapToLong(QueryDelta::calls).sum();
        return calls == 0 ? null : deltas.stream().mapToDouble(QueryDelta::execMs).sum() / calls;
    }

    private record Key(long queryId, String user) {
        static Key of(QueryDelta d) {
            return new Key(d.queryId(), d.username());
        }
    }
}
