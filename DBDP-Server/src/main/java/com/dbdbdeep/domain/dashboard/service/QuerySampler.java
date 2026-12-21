package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.dashboard.service.QueryCounterReader.Counter;
import com.dbdbdeep.domain.dashboard.service.QueryCounterReader.Key;
import com.dbdbdeep.domain.dashboard.service.QueryCounterReader.Snapshot;
import com.dbdbdeep.domain.history.service.QueryStatementRecorder;
import com.dbdbdeep.domain.history.service.WatchedQueryMatcher;
import com.dbdbdeep.global.exception.BusinessException;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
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
 * 1분마다 쿼리별 카운터를 읽어 늘어난 값을 저장한다. 이전 값은 메모리에 두므로 재시작 직후 1분은 빠진다.
 * 지표별 상위 쿼리에 더해, 분석한 관심 쿼리(watched_query, #126)는 순위와 상관없이 저장한다. 바인드로 실행된 같은 문장도
 * 관심 쿼리로 찾는다(WatchedQueryMatcher).
 * 끄려면 dashboard.sampling.enabled=false
 */
@Slf4j
@Component
@ConditionalOnProperty(name = "dashboard.sampling.enabled", havingValue = "true", matchIfMissing = true)
public class QuerySampler {

    /** 실행 시간, 디스크 읽기, 읽은 블록 전체, 호출 수 각각의 상위 개수 */
    static final int TOP = 10;
    /** query_sample 보관 기간. 쿼리별 이력(#125)을 위해 7일 남긴다. 연결당 하루 최대 약 6만 행 */
    static final Duration KEEP = Duration.ofDays(7);

    private final DbConnectionRepository connections;
    private final QueryCounterReader reader;
    private final QuerySampleStore store;
    private final QueryExampleStore examples;
    private final Map<UUID, Snapshot> previous = new ConcurrentHashMap<>();
    private final Set<UUID> running = ConcurrentHashMap.newKeySet();
    private final ExecutorService executor = Executors.newVirtualThreadPerTaskExecutor();
    private final WatchedQueryMatcher watched;
    private final QueryStatementRecorder statements;

    public QuerySampler(DbConnectionRepository connections, QueryCounterReader reader, QuerySampleStore store,
                        WatchedQueryMatcher watched, QueryExampleStore examples, QueryStatementRecorder statements) {
        this.connections = connections;
        this.reader = reader;
        this.store = store;
        this.watched = watched;
        this.examples = examples;
        this.statements = statements;
    }

    // LoadSampler와 같은 분을 재되 조회가 겹치지 않게 5초 뒤에 돈다
    @Scheduled(cron = "5 * * * * *")
    void sampleAll() {
        store.deleteBefore(Instant.now().minus(KEEP));
        examples.deleteBefore(Instant.now().minus(KEEP));
        List<DbConnection> all = connections.findAll();
        previous.keySet().retainAll(all.stream().map(DbConnection::getId).toList());
        watched.retain(previous.keySet());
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
            Snapshot now = reader.read(connectionId);
            Snapshot before = previous.put(connectionId, now);
            if (before == null || !before.source().equals(now.source())
                    || Duration.between(before.at(), now.at()).compareTo(LoadSample.MAX_GAP) > 0) {
                return;
            }
            Set<Long> executed = executed(before, now);
            List<QueryDelta> top = deltas(before, now, watched.ids(connectionId, executed));
            List<Long> ids = top.stream().map(QueryDelta::queryId).filter(id -> id != QueryDelta.TOTAL).distinct().toList();
            Map<Long, String> texts = ids.isEmpty() ? Map.of() : reader.texts(connectionId, ids);
            store.save(connectionId, top.stream().map(d -> d.withQuery(texts.get(d.queryId()))).toList());
            // 실제 문장 예시(#136, #199): 상위만이 아니라 이번 분에 실행된 쿼리 전부. 서비스 쿼리 검색에서 $n 없이 붙여 넣는다
            saveExamples(connectionId, now.at(), List.copyOf(executed));
            // 쿼리 문장 목록(#159): 상위 밖 쿼리도 테이블·막은 쿼리로 찾을 수 있게. 실패해도 지표는 저장된 뒤다
            statements.record(connectionId, executed, now.at());
        } catch (BusinessException e) {
            log.debug("쿼리 지표 수집 실패 connectionId={} {}", connectionId, e.getCode());
        } catch (RuntimeException e) {
            log.warn("쿼리 지표 수집 오류 connectionId={}", connectionId, e);
        }
    }

    /** 실행된 쿼리의 실제 문장 예시(#136, #199). 분석할 수 있는 문장만 둔다. 실패해도 지표 수집은 그대로 */
    void saveExamples(UUID connectionId, Instant at, List<Long> ids) {
        if (ids.isEmpty()) {
            return;
        }
        try {
            Map<Long, String> found = new java.util.HashMap<>(reader.examples(connectionId, ids));
            found.values().removeIf(sql -> !QueryPerformanceService.analyzable(sql));
            examples.save(connectionId, at, found);
        } catch (RuntimeException e) {
            log.debug("쿼리 예시 수집 실패 connectionId={} {}", connectionId, e.toString());
        }
    }

    /** 이 구간에 호출 수가 늘어난 queryid */
    static Set<Long> executed(Snapshot before, Snapshot now) {
        Set<Long> ids = new java.util.HashSet<>();
        now.counters().forEach((key, c) -> {
            Counter p = before.counters().get(key);
            if (p == null || c.calls() > p.calls()) {
                ids.add(key.queryId());
            }
        });
        return ids;
    }

    /** 지표별 상위 쿼리와 전체 합계. 값이 줄었으면(통계 초기화) 그 쿼리는 뺀다 */
    static List<QueryDelta> deltas(Snapshot before, Snapshot now) {
        return deltas(before, now, Set.of());
    }

    /** 지표별 상위 쿼리, 그 구간에 실행된 관심 쿼리, 전체 합계. 값이 줄었으면(통계 초기화) 그 쿼리는 뺀다 */
    static List<QueryDelta> deltas(Snapshot before, Snapshot now, Set<Long> watched) {
        List<QueryDelta> all = new ArrayList<>();
        long calls = 0;
        double exec = 0;
        long blks = 0;
        long hits = 0;
        for (Map.Entry<Key, Counter> e : now.counters().entrySet()) {
            Counter c = e.getValue();
            Counter p = before.counters().getOrDefault(e.getKey(), new Counter(0, 0, 0, 0));
            QueryDelta d = new QueryDelta(now.at(), e.getKey().queryId(), e.getKey().username(), null,
                    c.calls() - p.calls(), c.execMs() - p.execMs(), c.blksRead() - p.blksRead(), c.blksHit() - p.blksHit());
            if (d.calls() <= 0 || d.execMs() < 0 || d.blksRead() < 0 || d.blksHit() < 0) {
                continue;
            }
            all.add(d);
            calls += d.calls();
            exec += d.execMs();
            blks += d.blksRead();
            hits += d.blksHit();
        }
        Set<QueryDelta> top = new LinkedHashSet<>();
        for (Comparator<QueryDelta> by : List.of(Comparator.comparingDouble(QueryDelta::execMs),
                Comparator.comparingDouble(QueryDelta::blksRead), Comparator.comparingDouble(QueryDelta::blocks),
                Comparator.<QueryDelta>comparingDouble(QueryDelta::calls))) {
            all.stream().sorted(by.reversed()).limit(TOP).forEach(top::add);
        }
        all.stream().filter(d -> watched.contains(d.queryId())).forEach(top::add);
        List<QueryDelta> result = new ArrayList<>(top);
        result.add(new QueryDelta(now.at(), QueryDelta.TOTAL, "", null, calls, exec, blks, hits));
        return result;
    }

    @PreDestroy
    void close() {
        executor.shutdownNow();
    }
}
