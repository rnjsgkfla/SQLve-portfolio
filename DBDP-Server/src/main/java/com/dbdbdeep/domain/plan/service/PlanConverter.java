package com.dbdbdeep.domain.plan.service;

import com.dbdbdeep.domain.plan.config.PlanWarningProperties;
import com.dbdbdeep.domain.plan.dto.PlanNode;
import com.dbdbdeep.domain.plan.dto.PlanSummary;
import com.dbdbdeep.domain.plan.dto.PlanView;
import com.dbdbdeep.domain.plan.dto.PlanWarning;
import com.dbdbdeep.domain.plan.dto.PlanWorker;
import com.dbdbdeep.domain.plan.exception.PlanParseException;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * PostgreSQL EXPLAIN (FORMAT JSON) 결과를 화면용 노드 트리와 요약값으로 변환한다.
 * 계산 규칙은 docs/backend-mvp1a-plan.md 5.8절.
 */
@Component
public class PlanConverter {

    private static final JsonMapper MAPPER = JsonMapper.builder().build();

    private final PlanWarningProperties warning;

    /** 경고 기준값으로 생성 */
    public PlanConverter(PlanWarningProperties warning) {
        this.warning = warning;
    }

    /** EXPLAIN JSON 문자열 → 노드 트리 + 요약값 */
    public PlanView convert(String planJson) {
        JsonNode top = readTop(planJson);
        JsonNode planJsonRoot = top.get("Plan");

        int[] counter = {1};
        PlanNode raw = parseNode(planJsonRoot, 0, 1, counter);
        Double rootTime = raw.actualTotalTimeMs();
        Double rootCost = raw.totalCost();
        PlanNode root = withPercent(raw, rootTime, rootCost);

        return new PlanView(root, summarize(root, top));
    }

    /** 최상위 배열의 첫 원소를 꺼내고 구조를 확인 */
    private JsonNode readTop(String planJson) {
        if (planJson == null || planJson.isBlank()) {
            throw new PlanParseException("빈 JSON", null);
        }
        JsonNode tree;
        try {
            tree = MAPPER.readTree(planJson);
        } catch (JacksonException e) {
            throw new PlanParseException("JSON 형식 오류", e);
        }
        JsonNode top = tree != null && tree.isArray() && !tree.isEmpty() ? tree.get(0) : tree;
        if (top == null || !top.isObject() || top.get("Plan") == null || !top.get("Plan").isObject()) {
            throw new PlanParseException("Plan 항목이 없음", null);
        }
        return top;
    }

    /**
     * 노드 하나를 변환하고 자식을 재귀로 처리.
     * processes: 이 노드를 함께 실행한 프로세스 수(Gather 아래면 Worker 수 + 리더 1)
     */
    private PlanNode parseNode(JsonNode n, int depth, int processes, int[] counter) {
        int id = counter[0]++;
        String nodeType = str(n, "Node Type");
        Integer workersPlanned = intVal(n, "Workers Planned");
        Integer workersLaunched = intVal(n, "Workers Launched");

        // Gather 아래 노드의 loops에는 Worker가 포함되므로, 프로세스 수로 나눠 벽시계 시간에 맞춘다.
        int childProcesses = processes;
        if ("Gather".equals(nodeType) || "Gather Merge".equals(nodeType)) {
            Integer launched = workersLaunched != null ? workersLaunched : workersPlanned;
            childProcesses = (launched != null ? launched : 0) + 1;
        }

        Long loops = longVal(n, "Actual Loops");
        Double perLoopTime = dbl(n, "Actual Total Time");
        Double perLoopRows = dbl(n, "Actual Rows");
        Double totalTime = perLoopTime != null && loops != null ? round3(perLoopTime * loops / processes) : null;
        Long actualRows = perLoopRows != null && loops != null ? Math.round(perLoopRows * loops) : null;

        List<PlanNode> children = new ArrayList<>();
        JsonNode plans = n.get("Plans");
        if (plans != null && plans.isArray()) {
            for (JsonNode c : plans) {
                // Gather에 붙은 SubPlan·InitPlan은 Worker가 아니라 리더 혼자 실행하므로 나누지 않는다(#112)
                String relationship = str(c, "Parent Relationship");
                boolean leaderOnly = "SubPlan".equals(relationship) || "InitPlan".equals(relationship);
                children.add(parseNode(c, depth + 1, leaderOnly ? processes : childProcesses, counter));
            }
        }

        Double totalCost = dbl(n, "Total Cost");
        Long planRows = longVal(n, "Plan Rows");
        Long tempRead = longVal(n, "Temp Read Blocks");
        Long tempWritten = longVal(n, "Temp Written Blocks");
        List<PlanWorker> workers = workers(n);

        PlanNode node = PlanNode.builder()
                .id(id)
                .depth(depth)
                .parentRelationship(str(n, "Parent Relationship"))
                .subplanName(str(n, "Subplan Name"))
                .nodeType(nodeType)
                .joinType(str(n, "Join Type"))
                .strategy(str(n, "Strategy"))
                .relationName(str(n, "Relation Name"))
                .schema(str(n, "Schema"))
                .alias(str(n, "Alias"))
                .indexName(str(n, "Index Name"))
                .cteName(str(n, "CTE Name"))
                .scanDirection(str(n, "Scan Direction"))
                .parallelAware(bool(n, "Parallel Aware"))
                .filter(str(n, "Filter"))
                .indexCond(str(n, "Index Cond"))
                .recheckCond(str(n, "Recheck Cond"))
                .hashCond(str(n, "Hash Cond"))
                .mergeCond(str(n, "Merge Cond"))
                .joinFilter(str(n, "Join Filter"))
                .sortKey(strList(n, "Sort Key"))
                .groupKey(strList(n, "Group Key"))
                .startupCost(dbl(n, "Startup Cost"))
                .totalCost(totalCost)
                .planRows(planRows)
                .planWidth(intVal(n, "Plan Width"))
                .actualStartupTimeMs(dbl(n, "Actual Startup Time"))
                .actualTotalTimeMs(totalTime)
                .actualRows(actualRows)
                .loops(loops)
                .rowsRemovedByFilter(timesLoops(n, "Rows Removed by Filter", loops))
                .rowsRemovedByJoinFilter(timesLoops(n, "Rows Removed by Join Filter", loops))
                .rowsRemovedByIndexRecheck(timesLoops(n, "Rows Removed by Index Recheck", loops))
                .heapFetches(longVal(n, "Heap Fetches"))
                .sharedHitBlocks(longVal(n, "Shared Hit Blocks"))
                .sharedReadBlocks(longVal(n, "Shared Read Blocks"))
                .sharedDirtiedBlocks(longVal(n, "Shared Dirtied Blocks"))
                .sharedWrittenBlocks(longVal(n, "Shared Written Blocks"))
                .localHitBlocks(longVal(n, "Local Hit Blocks"))
                .localReadBlocks(longVal(n, "Local Read Blocks"))
                .tempReadBlocks(tempRead)
                .tempWrittenBlocks(tempWritten)
                .ioReadTimeMs(ioTime(n, "Read"))
                .ioWriteTimeMs(ioTime(n, "Write"))
                .sortMethod(str(n, "Sort Method"))
                .sortSpaceKb(longVal(n, "Sort Space Used"))
                .sortSpaceType(str(n, "Sort Space Type"))
                .hashBuckets(longVal(n, "Hash Buckets"))
                .hashBatches(longVal(n, "Hash Batches"))
                .originalHashBatches(longVal(n, "Original Hash Batches"))
                .hashPeakMemoryKb(longVal(n, "Peak Memory Usage"))
                .workersPlanned(workersPlanned)
                .workersLaunched(workersLaunched)
                .workers(workers)
                .selfTimeMs(totalTime != null ? round3(Math.max(0, totalTime - sum(children, PlanNode::actualTotalTimeMs))) : null)
                .selfCost(totalCost != null ? round3(Math.max(0, totalCost - sum(children, PlanNode::totalCost))) : null)
                .rowEstimateRatio(rowEstimateRatio(actualRows, planRows, loops))
                .children(List.copyOf(children))
                .build();

        long selfTemp = nz(tempRead) + nz(tempWritten)
                - children.stream().mapToLong(c -> nz(c.tempReadBlocks()) + nz(c.tempWrittenBlocks())).sum();
        return node.toBuilder().warnings(warnings(node, selfTemp)).build();
    }

    /** 루트 대비 자기 시간·자기 비용 비율을 트리 전체에 채움 */
    private PlanNode withPercent(PlanNode node, Double rootTime, Double rootCost) {
        List<PlanNode> children = node.children().stream()
                .map(c -> withPercent(c, rootTime, rootCost))
                .toList();
        return node.toBuilder()
                .timePercent(percent(node.selfTimeMs(), rootTime))
                .costPercent(percent(node.selfCost(), rootCost))
                .children(children)
                .build();
    }

    /** 노드 경고 코드 계산 */
    private List<PlanWarning> warnings(PlanNode n, long selfTemp) {
        List<PlanWarning> result = new ArrayList<>();
        boolean workerDisk = n.workers() != null
                && n.workers().stream().anyMatch(w -> "Disk".equals(w.sortSpaceType()));
        if ("Disk".equals(n.sortSpaceType()) || workerDisk) {
            result.add(PlanWarning.DISK_SORT);
        }
        if (n.hashBatches() != null && n.hashBatches() > 1) {
            result.add(PlanWarning.HASH_MULTI_BATCH);
        }
        if (selfTemp > 0) {
            result.add(PlanWarning.TEMP_IO);
        }
        if (n.rowEstimateRatio() != null && n.actualRows() != null
                && Math.max(n.actualRows(), nz(n.planRows()) * nz(n.loops())) >= warning.minRows()
                && (n.rowEstimateRatio() >= warning.rowEstimateFactor()
                    || n.rowEstimateRatio() <= 1 / warning.rowEstimateFactor())) {
            result.add(PlanWarning.ROW_ESTIMATE_OFF);
        }
        if ("Seq Scan".equals(n.nodeType())) {
            long scanned = n.actualRows() != null
                    ? n.actualRows() + nz(n.rowsRemovedByFilter())
                    : nz(n.planRows());
            if (scanned >= warning.seqScanLargeRows()) {
                result.add(PlanWarning.SEQ_SCAN_LARGE);
            }
        }
        long removed = nz(n.rowsRemovedByFilter()) + nz(n.rowsRemovedByJoinFilter());
        if (removed >= warning.minRows()
                && removed >= warning.rowsRemovedFactor() * Math.max(1, nz(n.actualRows()))) {
            result.add(PlanWarning.ROWS_REMOVED_HIGH);
        }
        if (n.workersPlanned() != null && n.workersLaunched() != null && n.workersLaunched() < n.workersPlanned()) {
            result.add(PlanWarning.WORKERS_NOT_LAUNCHED);
        }
        return List.copyOf(result);
    }

    /** 트리 전체를 훑어 요약값 계산 */
    private PlanSummary summarize(PlanNode root, JsonNode top) {
        List<PlanNode> all = new ArrayList<>();
        flatten(root, all);

        Set<String> seqScanTables = new LinkedHashSet<>();
        Long maxSort = null;
        Long maxHash = null;
        boolean hasDiskSort = false;
        int maxDepth = 0;
        Map<PlanWarning, Integer> warningCounts = new EnumMap<>(PlanWarning.class);
        for (PlanNode n : all) {
            if ("Seq Scan".equals(n.nodeType()) && n.relationName() != null) {
                seqScanTables.add(n.relationName());
            }
            if ("Memory".equals(n.sortSpaceType())) {
                maxSort = max(maxSort, n.sortSpaceKb());
            }
            if (n.workers() != null) {
                for (PlanWorker w : n.workers()) {
                    if ("Memory".equals(w.sortSpaceType())) {
                        maxSort = max(maxSort, w.sortSpaceKb());
                    }
                }
            }
            maxHash = max(maxHash, n.hashPeakMemoryKb());
            hasDiskSort |= n.warnings().contains(PlanWarning.DISK_SORT);
            maxDepth = Math.max(maxDepth, n.depth());
            n.warnings().forEach(w -> warningCounts.merge(w, 1, Integer::sum));
        }

        Long tempBlocks = root.tempReadBlocks() == null && root.tempWrittenBlocks() == null
                ? null : nz(root.tempReadBlocks()) + nz(root.tempWrittenBlocks());

        return PlanSummary.builder()
                .totalCost(root.totalCost())
                .planningTimeMs(dbl(top, "Planning Time"))
                .executionTimeMs(dbl(top, "Execution Time"))
                .sharedHitBlocks(root.sharedHitBlocks())
                .sharedReadBlocks(root.sharedReadBlocks())
                .tempBlocks(tempBlocks)
                .ioReadTimeMs(root.ioReadTimeMs())
                .maxSortMemoryKb(maxSort)
                .maxHashMemoryKb(maxHash)
                .hasSeqScan(!seqScanTables.isEmpty())
                .seqScanTables(List.copyOf(seqScanTables))
                .hasDiskSort(hasDiskSort)
                .nodeCount(all.size())
                .maxDepth(maxDepth)
                .slowestNodeId(slowest(all))
                .warningCounts(warningCounts)
                .build();
    }

    /** 자기 시간이 가장 큰 노드(실측이 없으면 자기 비용 기준) */
    private Integer slowest(List<PlanNode> all) {
        boolean measured = all.stream().anyMatch(n -> n.selfTimeMs() != null);
        PlanNode best = null;
        double bestValue = -1;
        for (PlanNode n : all) {
            Double v = measured ? n.selfTimeMs() : n.selfCost();
            if (v != null && v > bestValue) {
                best = n;
                bestValue = v;
            }
        }
        return best != null ? best.id() : null;
    }

    /** Worker 배열 변환 */
    private List<PlanWorker> workers(JsonNode n) {
        JsonNode arr = n.get("Workers");
        if (arr == null || !arr.isArray()) {
            return null;
        }
        List<PlanWorker> result = new ArrayList<>();
        for (JsonNode w : arr) {
            Long loops = longVal(w, "Actual Loops");
            Double time = dbl(w, "Actual Total Time");
            Double rows = dbl(w, "Actual Rows");
            result.add(new PlanWorker(
                    intVal(w, "Worker Number"),
                    time != null && loops != null ? Double.valueOf(round3(time * loops)) : time,
                    rows != null && loops != null ? Math.round(rows * loops) : null,
                    loops,
                    str(w, "Sort Method"),
                    longVal(w, "Sort Space Used"),
                    str(w, "Sort Space Type")));
        }
        return List.copyOf(result);
    }

    /** I/O 시간. PostgreSQL 17+는 Shared/Local/Temp로 나뉘고, 16 이하는 "I/O Read Time" 하나 */
    private Double ioTime(JsonNode n, String kind) {
        Double legacy = dbl(n, "I/O " + kind + " Time");
        if (legacy != null) {
            return legacy;
        }
        Double shared = dbl(n, "Shared I/O " + kind + " Time");
        Double local = dbl(n, "Local I/O " + kind + " Time");
        Double temp = dbl(n, "Temp I/O " + kind + " Time");
        if (shared == null && local == null && temp == null) {
            return null;
        }
        return round3(nz(shared) + nz(local) + nz(temp));
    }

    /** 실제 행 수 ÷ (예상 행 수 × loops) */
    private Double rowEstimateRatio(Long actualRows, Long planRows, Long loops) {
        if (actualRows == null || planRows == null || loops == null || planRows * loops == 0) {
            return null;
        }
        return round3((double) actualRows / (planRows * loops));
    }

    /** loop당 평균 값 × loops */
    private Long timesLoops(JsonNode n, String key, Long loops) {
        Double v = dbl(n, key);
        if (v == null) {
            return null;
        }
        return Math.round(v * (loops != null ? loops : 1));
    }

    /** 전위 순회로 노드 목록 만들기 */
    private void flatten(PlanNode n, List<PlanNode> out) {
        out.add(n);
        n.children().forEach(c -> flatten(c, out));
    }

    /** 자식 값 합계(null은 0) */
    private double sum(List<PlanNode> children, java.util.function.Function<PlanNode, Double> f) {
        return children.stream().map(f).mapToDouble(PlanConverter::nz).sum();
    }

    /** 비율(소수 1자리). 분모가 없거나 0이면 null */
    private Double percent(Double part, Double whole) {
        if (part == null || whole == null || whole <= 0) {
            return null;
        }
        return Math.round(part / whole * 1000) / 10.0;
    }

    /** null을 무시한 최댓값 */
    private static Long max(Long a, Long b) {
        if (a == null) {
            return b;
        }
        return b == null ? a : Math.max(a, b);
    }

    /** 소수 3자리 반올림 */
    private static double round3(double v) {
        return Math.round(v * 1000) / 1000.0;
    }

    /** null → 0 */
    private static long nz(Long v) {
        return v != null ? v : 0;
    }

    /** null → 0 */
    private static double nz(Double v) {
        return v != null ? v : 0;
    }

    /** 문자열 값 */
    private static String str(JsonNode n, String key) {
        JsonNode v = n.get(key);
        return v != null && v.isString() ? v.stringValue() : null;
    }

    /** 실수 값 */
    private static Double dbl(JsonNode n, String key) {
        JsonNode v = n.get(key);
        return v != null && v.isNumber() ? v.doubleValue() : null;
    }

    /** 정수 값(실수면 반올림) */
    private static Long longVal(JsonNode n, String key) {
        Double v = dbl(n, key);
        return v != null ? Math.round(v) : null;
    }

    /** int 값 */
    private static Integer intVal(JsonNode n, String key) {
        Long v = longVal(n, key);
        return v != null ? v.intValue() : null;
    }

    /** 불리언 값 */
    private static Boolean bool(JsonNode n, String key) {
        JsonNode v = n.get(key);
        return v != null && v.isBoolean() ? v.booleanValue() : null;
    }

    /** 문자열 배열 값 */
    private static List<String> strList(JsonNode n, String key) {
        JsonNode v = n.get(key);
        if (v == null || !v.isArray()) {
            return null;
        }
        List<String> result = new ArrayList<>();
        for (JsonNode s : v) {
            if (s.isString()) {
                result.add(s.stringValue());
            }
        }
        return List.copyOf(result);
    }
}
