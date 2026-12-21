package com.dbdbdeep.domain.erdmap.service;

import com.dbdbdeep.domain.analysis.service.SqlRefStore;
import com.dbdbdeep.domain.erdmap.dto.ErdMap;
import com.dbdbdeep.domain.plan.dto.PlanNode;
import com.dbdbdeep.domain.plan.dto.PlanView;
import com.dbdbdeep.domain.plan.dto.PlanWarning;
import com.dbdbdeep.domain.schema.dto.ForeignKeyInfo;
import com.dbdbdeep.domain.schema.dto.SchemaCatalog;
import com.dbdbdeep.domain.schema.dto.TableInfo;
import com.dbdbdeep.global.sql.SqlMasker;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 실행계획들을 테이블(노드)과 조인(선)으로 모은다 */
final class ErdMapBuilder {

    static final long SLOW_MS = 1000;
    private static final int MAX_PATTERNS = 3;
    private static final int MAX_RELATED = 10;
    private static final int MAX_CONDITIONS = 3;
    /** 지도에 기본으로 보여 줄 테이블 수(#169) */
    static final int TOP_TABLES = 10;
    /** 경계값이 비슷하면 늘려 보여 줄 최대 테이블 수 */
    static final int MAX_TABLES = 12;
    /** 10위 슬로우 시간 대비 이 비율 이상이면 '비슷함'으로 보고 이어 붙인다 */
    static final double SIMILAR_RATIO = 0.9;

    private static final String ID = "([A-Za-z_][\\w$]*|\"[^\"]+\")";
    /** 컬럼 = 컬럼. 별칭은 없을 수 있다(Index Cond에서 자기 컬럼은 별칭 없이 나온다) */
    private static final Pattern EQUALITY = Pattern.compile(
            "(?:" + ID + "\\.)?" + ID + "\\)?(?:::[\\w ]+)? = \\(?(?:" + ID + "\\.)?" + ID);

    /** 실측한 쿼리 하나 */
    record MeasuredQuery(String name, String sql, PlanView plan, UUID analysisId) {

        MeasuredQuery(String name, String sql, PlanView plan) {
            this(name, sql, plan, null);
        }

        double ms() {
            Double ms = plan.summary().executionTimeMs();
            return ms == null ? 0 : ms;
        }

        boolean slow() {
            return ms() >= SLOW_MS;
        }
    }

    private static final class TableStat {
        final Set<String> queries = new LinkedHashSet<>();
        final List<MeasuredQuery> slow = new ArrayList<>();
        double slowMs;
        final Map<PlanWarning, PatternStat> patterns = new LinkedHashMap<>();
    }

    private static final class PatternStat {
        double selfMs;
        double worstMs = -1;
        String text;
        final Set<String> queries = new LinkedHashSet<>();
    }

    private static final class JoinStat {
        final Set<String> queries = new LinkedHashSet<>();
        final Set<String> slowQueries = new LinkedHashSet<>();
        final Set<String> conditions = new LinkedHashSet<>();
        double maxQError = 1;
        ErdMap.Worst worst;
    }

    private record Pair(String source, String target) {

        static Pair of(String a, String b) {
            return a.compareTo(b) <= 0 ? new Pair(a, b) : new Pair(b, a);
        }
    }

    private final Map<String, TableStat> tables = new TreeMap<>();
    private final Map<Pair, JoinStat> joins = new LinkedHashMap<>();
    private final Map<String, TableInfo> schema = new HashMap<>();

    private Map<String, Integer> lockWaiters = Map.of();
    private Map<String, Integer> lockHolders = Map.of();
    private int issueQueries;
    private java.util.function.UnaryOperator<String> mask = SqlMasker::sql;
    /** 집계 기간(일). ErdMapService가 이 기간의 실측만 읽는다 */
    static final int WINDOW_DAYS = 7;

    static ErdMap build(String database, List<MeasuredQuery> queries, SchemaCatalog catalog, long sharedBuffers) {
        return build(database, queries, catalog, sharedBuffers, null, Map.of(), Map.of(), 0);
    }

    /**
     * @param version     최신 스키마 스냅샷의 버전·수집 시각. 없으면 요약을 null로 둔다
     * @param lockWaiters 테이블 이름 → 지금 그 테이블의 락을 기다리는 세션 수
     * @param lockHolders 테이블 이름 → 지금 그 테이블에 (강한·막는) 락을 보유한 세션 수
     * @param issueQueries 판정이 FIX·OPS_ACTION인 서로 다른 SQL 수
     */
    static ErdMap build(String database, List<MeasuredQuery> queries, SchemaCatalog catalog, long sharedBuffers,
                        SchemaVersion version, Map<String, Integer> lockWaiters, Map<String, Integer> lockHolders,
                        int issueQueries) {
        return build(database, queries, catalog, sharedBuffers, version, lockWaiters, lockHolders, issueQueries, SqlMasker::sql);
    }

    /** @param mask 화면에 보여 줄 조건식·SQL. 화면 가리기를 끄면 원문 그대로(#135) */
    static ErdMap build(String database, List<MeasuredQuery> queries, SchemaCatalog catalog, long sharedBuffers,
                        SchemaVersion version, Map<String, Integer> lockWaiters, Map<String, Integer> lockHolders,
                        int issueQueries, java.util.function.UnaryOperator<String> mask) {
        ErdMapBuilder builder = new ErdMapBuilder();
        builder.mask = mask;
        builder.lockWaiters = lockWaiters;
        builder.lockHolders = lockHolders;
        builder.issueQueries = issueQueries;
        return builder.run(database, queries, catalog, sharedBuffers, version);
    }

    record SchemaVersion(int version, java.time.OffsetDateTime collectedAt) {
    }

    private static ErdMap.Summary summary(SchemaCatalog catalog, SchemaVersion version) {
        if (catalog == null || version == null) {
            return null;
        }
        List<TableInfo> all = catalog.tables();
        return new ErdMap.Summary(version.version(), version.collectedAt(), all.size(),
                all.stream().mapToLong(t -> t.totalBytes() == null ? 0 : t.totalBytes()).sum(),
                all.stream().mapToLong(t -> t.rowEstimate() == null || t.rowEstimate() < 0 ? 0 : t.rowEstimate()).sum(),
                all.stream().mapToInt(t -> t.indexes() == null ? 0 : t.indexes().size()).sum());
    }

    private ErdMap run(String database, List<MeasuredQuery> queries, SchemaCatalog catalog, long sharedBuffers,
                       SchemaVersion version) {
        if (catalog != null) {
            // 실행계획의 이름에는 스키마가 없다. 같은 이름이면 public을 쓴다
            catalog.tables().forEach(t -> schema.merge(t.name(), t, (a, b) -> "public".equals(a.schema()) ? a : b));
        }
        for (MeasuredQuery q : queries) {
            add(q);
        }
        double totalSlow = tables.values().stream().mapToDouble(t -> t.slowMs).sum();
        Set<String> shown = top();
        List<ErdMap.Table> nodes = tables.entrySet().stream().filter(e -> shown.contains(e.getKey()))
                .map(e -> node(e.getKey(), e.getValue(), totalSlow, sharedBuffers)).toList();
        List<ErdMap.Join> edges = joins.entrySet().stream()
                .filter(e -> shown.contains(e.getKey().source()) && shown.contains(e.getKey().target()))
                .map(e -> edge(e.getKey(), e.getValue()))
                .sorted(Comparator.comparing(ErdMap.Join::source).thenComparing(ErdMap.Join::target)).toList();
        List<String> hidden = schema.keySet().stream().filter(name -> !tables.containsKey(name)).sorted().toList();
        List<String> others = tables.keySet().stream().filter(name -> !shown.contains(name)).toList();
        return new ErdMap(database, SLOW_MS, queries.size(), (int) queries.stream().filter(MeasuredQuery::slow).count(),
                issueQueries, WINDOW_DAYS, new ErdMap.EdgeLegend(3, 2), nodes, edges, hidden, others,
                summary(catalog, version));
    }

    /**
     * 지도에 그릴 테이블(#169): 슬로우 시간이 큰 순 상위 10개.
     * 11·12위의 슬로우 시간이 10위의 SIMILAR_RATIO 이상이면 순서대로 이어 붙인다(최대 12개).
     * 슬로우 테이블이 10개보다 적으면 슬로우 쿼리 수 → 실측 쿼리 수 → 크기 순으로 채운다
     */
    private Set<String> top() {
        List<String> ranked = tables.entrySet().stream()
                .sorted(Comparator.comparingDouble((Map.Entry<String, TableStat> e) -> e.getValue().slowMs).reversed()
                        .thenComparing(e -> e.getValue().slow.size(), Comparator.reverseOrder())
                        .thenComparing(e -> e.getValue().queries.size(), Comparator.reverseOrder())
                        .thenComparing(e -> bytes(e.getKey()), Comparator.reverseOrder())
                        .thenComparing(Map.Entry::getKey))
                .map(Map.Entry::getKey).toList();
        int count = Math.min(TOP_TABLES, ranked.size());
        if (count == TOP_TABLES) {
            double edge = tables.get(ranked.get(TOP_TABLES - 1)).slowMs;
            while (edge > 0 && count < Math.min(MAX_TABLES, ranked.size())
                    && tables.get(ranked.get(count)).slowMs >= edge * SIMILAR_RATIO) {
                count++;
            }
        }
        return Set.copyOf(ranked.subList(0, count));
    }

    private long bytes(String name) {
        TableInfo info = schema.get(name);
        return info == null || info.totalBytes() == null ? 0 : info.totalBytes();
    }

    private void add(MeasuredQuery q) {
        Map<String, String> aliases = new HashMap<>();
        collectAliases(q.plan().root(), aliases);
        for (String table : new LinkedHashSet<>(aliases.values())) {
            TableStat t = tables.computeIfAbsent(table, k -> new TableStat());
            t.queries.add(q.name());
            if (q.slow()) {
                t.slow.add(q);
            }
        }
        visit(q, q.plan().root(), null, aliases);
    }

    private static void collectAliases(PlanNode node, Map<String, String> aliases) {
        if (node.relationName() != null) {
            aliases.put(node.alias() == null ? node.relationName() : node.alias(), node.relationName());
        }
        node.children().forEach(c -> collectAliases(c, aliases));
    }

    /** @param join 이 노드를 감싼 가장 가까운 조인 노드 */
    private void visit(MeasuredQuery q, PlanNode node, PlanNode join, Map<String, String> aliases) {
        PlanNode here = node.joinType() != null ? node : join;
        if (node.relationName() != null && q.slow()) {
            TableStat t = tables.get(node.relationName());
            double self = node.selfTimeMs() == null ? 0 : node.selfTimeMs();
            t.slowMs += self;
            for (PlanWarning w : node.warnings()) {
                PatternStat p = t.patterns.computeIfAbsent(w, k -> new PatternStat());
                p.selfMs += self;
                p.queries.add(q.name());
                if (self > p.worstMs) {
                    p.worstMs = self;
                    p.text = describe(w, node, self);
                }
            }
        }
        addJoins(q, here, node.hashCond(), null, aliases);
        addJoins(q, here, node.mergeCond(), null, aliases);
        addJoins(q, here, node.joinFilter(), null, aliases);
        // Nested Loop의 조인 조건은 안쪽 인덱스 조건에 있다. 별칭 없는 컬럼은 자기 테이블 것이다
        addJoins(q, here, node.indexCond(), node.relationName(), aliases);
        addJoins(q, here, node.recheckCond(), node.relationName(), aliases);
        node.children().forEach(c -> visit(q, c, here, aliases));
    }

    private void addJoins(MeasuredQuery q, PlanNode join, String condition, String own, Map<String, String> aliases) {
        if (condition == null || join == null) {
            return;
        }
        Matcher m = EQUALITY.matcher(condition);
        while (m.find()) {
            String left = m.group(1) == null ? own : aliases.get(unquote(m.group(1)));
            String right = m.group(3) == null ? own : aliases.get(unquote(m.group(3)));
            if (left == null || right == null || left.equals(right)) {
                continue;
            }
            JoinStat j = joins.computeIfAbsent(Pair.of(left, right), k -> new JoinStat());
            j.queries.add(q.name());
            if (q.slow()) {
                j.slowQueries.add(q.name());
            }
            if (j.conditions.size() < MAX_CONDITIONS) {
                j.conditions.add(mask.apply(condition));
            }
            double error = qError(join.rowEstimateRatio());
            if (error > j.maxQError) {
                j.maxQError = error;
                j.worst = new ErdMap.Worst(q.name(), join.nodeType());
            }
        }
    }

    private static double qError(Double ratio) {
        return ratio == null || ratio <= 0 ? 1 : Math.max(ratio, 1 / ratio);
    }

    private ErdMap.Table node(String name, TableStat t, double totalSlowMs, long sharedBuffers) {
        TableInfo info = schema.get(name);
        long bytes = info == null || info.totalBytes() == null ? 0 : info.totalBytes();
        List<Map.Entry<PlanWarning, PatternStat>> patterns = t.patterns.entrySet().stream()
                .sorted(Comparator.comparingDouble((Map.Entry<PlanWarning, PatternStat> e) -> e.getValue().selfMs).reversed())
                .limit(MAX_PATTERNS).toList();
        List<ErdMap.SlowQuery> related = t.slow.stream().sorted(Comparator.comparingDouble(MeasuredQuery::ms).reversed())
                .limit(MAX_RELATED).map(q -> {
                    List<Integer> numbers = new ArrayList<>();
                    for (int i = 0; i < patterns.size(); i++) {
                        if (patterns.get(i).getValue().queries.contains(q.name())) {
                            numbers.add(i + 1);
                        }
                    }
                    return new ErdMap.SlowQuery(q.name(), round(q.ms() / 1000, 2), "ok", q.sql(), numbers,
                            mask.apply(q.sql()), q.analysisId(),
                            q.analysisId() == null ? null : SqlRefStore.forAnalysis(q.analysisId()));
                }).toList();
        return new ErdMap.Table(name, info == null ? null : info.rowEstimate(), bytes,
                sharedBuffers > 0 ? round((double) bytes / sharedBuffers, 3) : 0, role(name, info),
                t.queries.size(), t.slow.size(), 0, round(t.slowMs / 1000, 2),
                totalSlowMs > 0 ? round(t.slowMs / totalSlowMs, 3) : 0,
                info == null ? null : info.lastAnalyzedAt(), deadRatio(info),
                patterns.stream().map(e -> new ErdMap.Pattern(e.getKey().name(), e.getValue().text,
                        List.copyOf(e.getValue().queries))).toList(),
                related, info == null || info.indexes() == null ? 0 : info.indexes().size(),
                lockWaiters.getOrDefault(name, 0), lockHolders.getOrDefault(name, 0));
    }

    /** 다른 테이블을 둘 이상 참조하고, 참조받는 것보다 참조하는 것이 많으면 팩트로 본다 */
    private String role(String name, TableInfo info) {
        int out = info == null ? 0 : info.foreignKeys().size();
        long in = schema.values().stream().flatMap(t -> t.foreignKeys().stream()).filter(fk -> fk.refTable().equals(name)).count();
        return out >= 2 && out > in ? "fact" : "dimension";
    }

    private static double deadRatio(TableInfo info) {
        if (info == null || info.liveRows() == null || info.deadRows() == null || info.liveRows() + info.deadRows() == 0) {
            return 0;
        }
        return round((double) info.deadRows() / (info.liveRows() + info.deadRows()), 3);
    }

    private ErdMap.Join edge(Pair pair, JoinStat j) {
        List<String> fks = new ArrayList<>();
        fks.addAll(foreignKeys(pair.source(), pair.target()));
        fks.addAll(foreignKeys(pair.target(), pair.source()));
        return new ErdMap.Join(pair.source(), pair.target(), !fks.isEmpty(), fks, j.queries.size(), j.slowQueries.size(),
                round(j.maxQError, 1), j.worst, List.copyOf(j.conditions));
    }

    private List<String> foreignKeys(String from, String to) {
        TableInfo info = schema.get(from);
        if (info == null) {
            return List.of();
        }
        return info.foreignKeys().stream().filter(fk -> fk.refTable().equals(to)).map((ForeignKeyInfo fk) ->
                from + "(" + String.join(", ", fk.columns()) + ")→" + to).toList();
    }

    private static String describe(PlanWarning w, PlanNode n, double selfMs) {
        String time = String.format(Locale.ROOT, "자기 시간 %.1f s", selfMs / 1000);
        long kept = n.actualRows() == null ? 0 : n.actualRows();
        long read = kept + (n.rowsRemovedByFilter() == null ? 0 : n.rowsRemovedByFilter());
        long loops = n.loops() == null ? 1 : n.loops();
        return switch (w) {
            case SEQ_SCAN_LARGE -> String.format(Locale.ROOT, "%s 전체를 Seq Scan으로 읽음 (%,d행을 읽어 %,d행 남김, %s)",
                    n.relationName(), read, kept, time);
            case ROWS_REMOVED_HIGH -> String.format(Locale.ROOT, "%,d행을 읽어 %,d행만 남김 (%s)", read, kept, time);
            case ROW_ESTIMATE_OFF -> String.format(Locale.ROOT, "행 수를 %,d로 추정했지만 실제 %,d행 (%.0f배 차이)",
                    (n.planRows() == null ? 0 : n.planRows()) * loops, kept, qError(n.rowEstimateRatio()));
            case DISK_SORT -> "정렬이 메모리에 다 들어가지 않아 디스크를 씀 (" + time + ")";
            case HASH_MULTI_BATCH -> "해시가 메모리에 다 들어가지 않아 여러 번 나눠 처리함 (" + time + ")";
            case TEMP_IO -> "임시 파일을 읽거나 씀 (" + time + ")";
            case WORKERS_NOT_LAUNCHED -> "계획한 병렬 Worker가 다 뜨지 않음 (" + time + ")";
        };
    }

    private static String unquote(String id) {
        return id.startsWith("\"") ? id.substring(1, id.length() - 1) : id;
    }

    private static double round(double v, int digits) {
        double unit = Math.pow(10, digits);
        return Math.round(v * unit) / unit;
    }
}
