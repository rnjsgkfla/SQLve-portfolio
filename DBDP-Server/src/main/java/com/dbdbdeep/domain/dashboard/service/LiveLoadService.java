package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.monitoring.dto.ResourcePoint;
import com.dbdbdeep.domain.monitoring.dto.ResourceSeries;
import com.dbdbdeep.domain.monitoring.dto.ResourcesResponse;
import com.dbdbdeep.global.exception.BusinessException;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * 최근 5분의 응답시간·QPS·TPS. 2초마다 카운터를 읽어 메모리에 쌓는다. 서버 1대 기준이다.
 *
 * <p>상태가 정상(OK)인 등록 연결은 화면을 보는 사람이 없어도 늘 수집해서, 대시보드를 열자마자 5분치가 보인다(#110).
 * 그 밖의 연결(상한 밖, 수집 꺼짐)은 누가 볼 때만 수집하고 1분 동안 아무도 묻지 않으면 멈춘다.
 * 2초 이력이 5분보다 짧으면(재시작 직후, 처음 보는 연결) 앞부분을 1분 수집(load_sample)으로 채운다.
 */
@Slf4j
@Service
public class LiveLoadService {

    static final Duration RANGE = Duration.ofMinutes(5);
    static final Duration STEP = Duration.ofSeconds(2);
    static final Duration IDLE = Duration.ofMinutes(1);
    /** 수집이 이보다 오래 끊기면 그 사이는 이어 계산하지 않고 비워 둔다 */
    static final Duration MAX_GAP = STEP.multipliedBy(3);
    /** 늘 수집하는 연결 상한. 카운터 조회 1번(약 2ms)이라 대상 DB 부담은 작지만 연결이 많아지면 끊는다 */
    static final int ALWAYS_LIMIT = 20;

    private final LoadCounterReader reader;
    private final DbConnectionRepository connections;
    private final LoadSampleStore minuteSamples;
    private final boolean alwaysOn;
    private final Map<UUID, Watch> watches = new ConcurrentHashMap<>();
    private final ScheduledExecutorService executor =
            Executors.newScheduledThreadPool(2, Thread.ofPlatform().daemon().name("live-load-", 0).factory());

    public LiveLoadService(LoadCounterReader reader, DbConnectionRepository connections, LoadSampleStore minuteSamples,
                           @Value("${dashboard.sampling.enabled:true}") boolean alwaysOn) {
        this.reader = reader;
        this.connections = connections;
        this.minuteSamples = minuteSamples;
        this.alwaysOn = alwaysOn;
    }

    /**
     * 정상 연결은 늘 수집한다(#110). 새로 정상이 된 연결은 시작하고, 지워졌거나 정상이 아니게 된 연결은 늘 수집을 푼다
     * (풀린 연결은 누가 보고 있으면 계속, 아니면 1분 뒤 멈춘다).
     */
    @Scheduled(initialDelay = 5_000, fixedDelay = 30_000)
    void keepAlwaysOn() {
        if (!alwaysOn) {
            return;
        }
        List<UUID> ok = connections.findAll().stream().filter(c -> c.getStatus() == ConnectionStatus.OK)
                .map(DbConnection::getId).sorted().limit(ALWAYS_LIMIT).toList();
        Set<UUID> keep = Set.copyOf(ok);
        watches.forEach((id, w) -> {
            if (!keep.contains(id)) {
                w.pinned = false;
            }
        });
        for (UUID id : ok) {
            Watch watch = watches.get(id);
            if (watch == null) {
                try {
                    LoadCounters first = reader.read(id);
                    watch = watches.computeIfAbsent(id, k -> start(k, first));
                } catch (RuntimeException e) {
                    log.debug("실시간 지표 상시 수집 시작 실패 connectionId={} {}", id, e.getClass().getSimpleName());
                    continue;
                }
            }
            watch.pinned = true;
        }
    }

    /** 첫 요청은 카운터를 한 번 읽고 수집을 시작한다. 접속·확장 문제는 이때 오류로 알린다 */
    public ResourcesResponse recent(UUID connectionId) {
        if (!connections.existsById(connectionId)) {
            stop(connectionId);
            throw new ConnectionNotFoundException();
        }
        Watch watch = watches.get(connectionId);
        if (watch == null) {
            LoadCounters first = reader.read(connectionId);
            watch = watches.computeIfAbsent(connectionId, id -> start(id, first));
        }
        watch.lastRequested = System.nanoTime();
        List<LoadCounters> live = watch.snapshot();
        return toResponse(backfill(connectionId, live), live);
    }

    /** 2초 이력이 5분보다 짧으면 그 앞을 1분 수집으로 채운다. 1분 수집이 없거나 꺼져 있으면 빈 목록 */
    private List<LoadCounters> backfill(UUID connectionId, List<LoadCounters> live) {
        Instant firstLive = live.getFirst().at();
        Instant from = live.getLast().at().minus(RANGE);
        if (!firstLive.isAfter(from.plus(STEP.multipliedBy(5)))) {
            return List.of();
        }
        try {
            return minuteSamples.since(connectionId, from).stream().map(LoadSample::counters)
                    .filter(c -> c.at().isBefore(firstLive)).toList();
        } catch (RuntimeException e) {
            log.debug("1분 이력으로 채우기 실패 connectionId={} {}", connectionId, e.getClass().getSimpleName());
            return List.of();
        }
    }

    /** 수집 중인 연결 수(테스트용) */
    int watching() {
        return watches.size();
    }

    @PreDestroy
    void close() {
        executor.shutdownNow();
    }

    private Watch start(UUID connectionId, LoadCounters first) {
        Watch watch = new Watch(first);
        watch.task = executor.scheduleWithFixedDelay(() -> tick(connectionId, watch),
                STEP.toMillis(), STEP.toMillis(), TimeUnit.MILLISECONDS);
        return watch;
    }

    private void tick(UUID connectionId, Watch watch) {
        if (!watch.pinned && System.nanoTime() - watch.lastRequested > IDLE.toNanos()) {
            stop(connectionId);
            return;
        }
        try {
            watch.add(reader.read(connectionId));
        } catch (ConnectionNotFoundException e) {
            stop(connectionId);
        } catch (BusinessException e) {
            // 한 번 실패하면 그 시점의 점만 비운다
            log.debug("실시간 지표 수집 실패 connectionId={} {}", connectionId, e.getCode());
        } catch (RuntimeException e) {
            // 예외가 새면 이후 수집이 모두 멈춘다
            log.warn("실시간 지표 수집 오류 connectionId={}", connectionId, e);
        }
    }

    private void stop(UUID connectionId) {
        Watch watch = watches.remove(connectionId);
        if (watch != null && watch.task != null) {
            watch.task.cancel(false);
        }
    }

    static ResourcesResponse toResponse(List<LoadCounters> samples) {
        return toResponse(List.of(), samples);
    }

    /**
     * @param minutes 2초 이력 앞을 채우는 1분 수집(시각 순, live 첫 점보다 앞). 그 구간 점은 1분 평균이다
     * @param live    2초 수집(시각 순, 1개 이상)
     */
    static ResourcesResponse toResponse(List<LoadCounters> minutes, List<LoadCounters> live) {
        List<LoadCounters> samples = new ArrayList<>(minutes);
        samples.addAll(live);
        Instant to = samples.getLast().at();
        List<ResourcePoint> response = new ArrayList<>();
        List<ResourcePoint> qps = new ArrayList<>();
        List<ResourcePoint> tps = new ArrayList<>();
        for (int i = 1; i < samples.size(); i++) {
            LoadCounters before = samples.get(i - 1);
            LoadCounters now = samples.get(i);
            Duration gap = Duration.between(before.at(), now.at());
            // 1분 수집 구간(마지막 1분 점 → 첫 2초 점 포함)은 1분 간격을 허용한다
            Duration maxGap = i <= minutes.size() ? LoadSample.MAX_GAP : MAX_GAP;
            if (!now.continues(before) || gap.compareTo(maxGap) > 0 || !gap.isPositive()) {
                continue;
            }
            double seconds = gap.toNanos() / 1e9;
            long calls = now.calls() - before.calls();
            qps.add(new ResourcePoint(now.at(), calls / seconds));
            // 작업자 수가 커밋보다 먼저 반영된 순간은 잠깐 음수가 된다. 그 점만 비운다
            if (now.commits() >= before.commits()) {
                tps.add(new ResourcePoint(now.at(), (now.commits() - before.commits()) / seconds));
            }
            // 끝난 SQL이 없으면 응답시간도 없다(0으로 채우지 않음)
            if (calls > 0) {
                response.add(new ResourcePoint(now.at(), (now.execMs() - before.execMs()) / calls));
            }
        }
        return new ResourcesResponse(to.minus(RANGE), to, STEP.toSeconds(), List.of(
                new ResourceSeries("response", "ms", response),
                new ResourceSeries("qps", "count", qps),
                new ResourceSeries("tps", "count", tps)), minutes.isEmpty() ? null : live.getFirst().at());
    }

    /** 연결 하나의 수집 상태 */
    private static final class Watch {
        private final Deque<LoadCounters> samples = new ArrayDeque<>();
        private volatile long lastRequested = System.nanoTime();
        private volatile ScheduledFuture<?> task;
        /** 늘 수집하는 연결이면 아무도 묻지 않아도 멈추지 않는다 */
        private volatile boolean pinned;

        Watch(LoadCounters first) {
            samples.add(first);
        }

        synchronized void add(LoadCounters sample) {
            samples.add(sample);
            while (samples.getFirst().at().isBefore(sample.at().minus(RANGE))) {
                samples.removeFirst();
            }
        }

        synchronized List<LoadCounters> snapshot() {
            return List.copyOf(samples);
        }
    }
}
