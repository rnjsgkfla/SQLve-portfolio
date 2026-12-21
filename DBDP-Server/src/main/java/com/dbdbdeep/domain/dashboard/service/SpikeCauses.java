package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.Spike;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.SpikeCause;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.SpikeChange;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.SpikeQuery;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.SpikeSummary;
import com.dbdbdeep.domain.dashboard.service.LoadTrend.Minute;
import com.dbdbdeep.domain.dashboard.service.SpikeDetector.Interval;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.ToDoubleFunction;

/**
 * 튄 구간의 원인(설계 문서 1~4장). LLM 없이 측정값, 규칙, 문장 틀로 만든다.
 * CPU 포화(node_exporter)는 수집하지 않아 판정하지 않는다.
 * 락 대기(#77): pg_stat_statements는 끝난 문장만 세서, 락을 기다리는 동안은 응답시간이 그대로이고 락이 풀린 뒤에야 튄다.
 * 그래서 튀기 직전 LOCK_LOOKBACK분 안에 1분 수집이 본 락 대기(가장 오래 기다린 세션)로 판정한다.
 * 대량 읽기(#77): 데이터가 캐시에 있으면 순차 스캔 폭주에도 디스크 읽기는 그대로라, 캐시를 포함한 읽은 양으로 따로 본다.
 */
final class SpikeCauses {

    private static final long BLOCK_BYTES = 8192;
    /** 이보다 적게 움직이면 변화 없음 */
    private static final double UNCHANGED = 1.2;
    private static final double QUERY_SHARE = 0.3;
    private static final double QUERY_RATIO = 2;
    private static final int MAX_QUERIES = 3;
    private static final int MIN_CALLS = 30;
    /** 이보다 적은 임시 파일은 원인으로 보지 않는다. 0에서 조금 생긴 값도 배수로는 무한대라서(#77, M1에서 0.12 MB/s) */
    private static final double MIN_TEMP_MB_PER_SECOND = 1;
    /** 튀기 시작하기 전 이만큼(분) 안의 락 대기를 본다 */
    private static final int LOCK_LOOKBACK = 10;
    /** 이보다 오래 기다린 세션이 있어야 락 대기로 본다. 짧은 행 잠금은 평소에도 있다 */
    private static final double LOCK_WAIT_SECONDS = 10;
    /** 대량 읽기는 읽은 양이 이만큼(MB/s) 이상 늘어야 본다. 읽는 양이 적은 밤에는 조금만 늘어도 2배가 넘어서(#79 리뷰) */
    private static final double MIN_SCAN_INCREASE_MB_PER_SECOND = 20;
    /** 조회 쿼리. 대량 읽기의 원인 쿼리가 이것일 때만 순차 스캔을 안내한다(쓰기도 페이지를 건드려 blks_hit를 늘린다) */
    private static final Set<String> READ_VERBS = Set.of("SELECT", "WITH", "TABLE", "VALUES");
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm").withZone(DashboardService.SEOUL);

    /** 원인 유형 */
    enum Type {
        TRAFFIC("요청 급증", "호출 수", QueryDelta::calls),
        LOCK("락 대기", "실행 시간", QueryDelta::execMs),
        DISK("디스크 읽기", "DB 디스크 읽기", QueryDelta::blksRead),
        SCAN("대량 읽기", "DB 읽은 양", QueryDelta::blocks),
        TEMP("임시 파일", "실행 시간", QueryDelta::execMs),
        UNKNOWN("원인 미확인", "실행 시간", QueryDelta::execMs);

        final String label;
        final String shareLabel;
        final ToDoubleFunction<QueryDelta> metric;

        Type(String label, String shareLabel, ToDoubleFunction<QueryDelta> metric) {
            this.label = label;
            this.shareLabel = shareLabel;
            this.metric = metric;
        }
    }

    /** 쿼리별 증가분 조회. 하루치는 커서 튄 구간마다 필요한 만큼만 읽는다 */
    interface QueryLoader {
        List<QueryDelta> between(Instant from, Instant to);
    }

    private record Found(String id, boolean response, Interval at) {
    }

    private final LoadTrend trend;
    private final QueryLoader queryLoader;
    private final List<Found> found = new ArrayList<>();

    SpikeCauses(LoadTrend trend, QueryLoader queryLoader) {
        this.trend = trend;
        this.queryLoader = queryLoader;
        Double[] response = new Double[LoadTrend.MINUTES];
        Double[] qps = new Double[LoadTrend.MINUTES];
        for (int i = 0; i < LoadTrend.MINUTES; i++) {
            response[i] = trend.minute(i).responseMs();
            qps[i] = trend.minute(i).qps();
        }
        add("rt", true, SpikeDetector.find(response, i -> trend.minute(i).calls >= MIN_CALLS, false));
        add("tr", false, SpikeDetector.find(qps, i -> true, false));
        add("dr", false, SpikeDetector.find(qps, i -> true, true));
    }

    private void add(String prefix, boolean response, List<Interval> intervals) {
        intervals.forEach(s -> found.add(new Found(prefix + "-" + trend.startOf(s.start()).getEpochSecond(), response, s)));
    }

    List<Spike> responseSpikes() {
        return spikes(true);
    }

    List<Spike> trafficSpikes() {
        return spikes(false);
    }

    /** 마커는 최고점에 찍는다 */
    private List<Spike> spikes(boolean response) {
        return found.stream().filter(f -> f.response() == response)
                .sorted(Comparator.comparingInt(f -> f.at().start()))
                .map(f -> new Spike(f.id(), range(f.at(), "–"), LoadTrend.at(f.at().peak()), "cause-" + f.id())).toList();
    }

    List<SpikeCause> causes() {
        return found.stream().map(this::cause).toList();
    }

    private SpikeCause cause(Found f) {
        Interval s = f.at();
        // 원인은 상승 시작부터 최고점까지로 계산하고, 그 앞 30분과 비교한다
        Minute now = trend.sum(s.rise(), s.peak() + 1);
        Minute before = trend.sum(s.rise() - SpikeDetector.BASELINE, s.rise());
        Change qps = new Change("트래픽 (QPS)", before.qps(), now.qps(), "");
        Change response = new Change("평균 응답시간", before.responseMs(), now.responseMs(), " ms");
        Change disk = new Change("DB 디스크 읽기", megabytes(before, before.blksRead * BLOCK_BYTES), megabytes(now, now.blksRead * BLOCK_BYTES), " MB/s");
        Change hit = new Change("캐시 적중률", hitPercent(before), hitPercent(now), "%");
        Change read = new Change("DB 읽은 양 (캐시 포함)", megabytes(before, (before.blksRead + before.blksHit) * BLOCK_BYTES),
                megabytes(now, (now.blksRead + now.blksHit) * BLOCK_BYTES), " MB/s");
        Change temp = new Change("임시 파일", megabytes(before, before.tempBytes), megabytes(now, now.tempBytes), " MB/s");
        // 락 대기는 상승 직전 LOCK_LOOKBACK분부터 최고점까지, 비교는 그 앞의 나머지 기준 구간
        Minute lockNow = trend.sum(s.rise() - LOCK_LOOKBACK, s.peak() + 1);
        Minute lockBefore = trend.sum(s.rise() - SpikeDetector.BASELINE, s.rise() - LOCK_LOOKBACK);
        Change waiters = new Change("락 대기 세션 (최대)", (double) lockBefore.lockWaiters, (double) lockNow.lockWaiters, "개", true);
        Change longest = new Change("가장 오래 기다린 시간", lockBefore.lockWaitSeconds, lockNow.lockWaitSeconds, " s", true);
        Type type = s.drop() ? Type.UNKNOWN : type(qps, longest, disk, hit, read, temp);

        Double peak = f.response() ? trend.minute(s.peak()).responseMs() : trend.minute(s.peak()).qps();
        List<Change> changes = switch (type) {
            case TRAFFIC -> List.of(qps, response);
            case LOCK -> List.of(waiters, longest, qps);
            case DISK -> List.of(qps, disk, hit);
            case SCAN -> List.of(qps, read, disk);
            case TEMP -> List.of(temp, qps);
            case UNKNOWN -> List.of(qps, response, disk);
        };
        List<SpikeQuery> top = s.drop() ? List.of() : queries(s, type);
        return new SpikeCause("cause-" + f.id(),
                f.response() ? "응답 지연 원인" : s.drop() ? "트래픽 급감 원인" : "트래픽 급증 원인",
                range(s, " – ") + (s.ongoing() ? " · 진행 중" : ""),
                (s.end() - s.start() + 1) + "분 구간",
                TIME.format(trend.startOf(s.peak())) + (s.drop() ? " 최저" : " 최고") + " / 직전 30분과 비교",
                new SpikeSummary(f.response() ? "응답" : "QPS", type == Type.UNKNOWN ? type.label : type.label + " 추정",
                        "평소 " + times(peak / s.base()), LoadTrend.number(s.base(), ""), LoadTrend.number(peak, ""),
                        f.response() ? "ms" : "", text(type, s, qps, disk, read, temp, lockNow, top)),
                changes.stream().map(Change::toDto).toList(), top);
    }

    /**
     * 위에서부터 처음 맞는 규칙 하나: 요청 급증 → 락 대기 → 디스크 읽기 → 임시 파일 → 대량 읽기 → 원인 미확인.
     * 요청이 늘면 락 경합·디스크도 함께 늘어서 요청 급증을 먼저 본다. 디스크 읽기는 대량 읽기의 한 경우라 먼저 본다
     * (캐시에 없으면 디스크, 있으면 대량 읽기). 큰 정렬·해시로 임시 파일을 쓰는 쿼리는 입력도 많이 읽으므로, 하한을 넘은
     * 임시 파일을 대량 읽기보다 먼저 본다(#79 리뷰). 락 대기는 기준 구간에는 없던 긴 대기일 때만 본다(늘 기다리는 세션은
     * 원인이 아니다, #81 리뷰).
     */
    private static Type type(Change qps, Change longestLockWait, Change disk, Change hit, Change read, Change temp) {
        if (qps.ratio() >= 1.5) {
            return Type.TRAFFIC;
        }
        if (longestLockWait.now() != null && longestLockWait.now() >= LOCK_WAIT_SECONDS
                && (longestLockWait.before() == null || longestLockWait.before() < LOCK_WAIT_SECONDS)) {
            return Type.LOCK;
        }
        if (disk.ratio() >= 2 && hit.before() != null && hit.now() != null && hit.before() - hit.now() >= 3) {
            return Type.DISK;
        }
        if (temp.ratio() >= 2 && temp.now() != null && temp.now() >= MIN_TEMP_MB_PER_SECOND) {
            return Type.TEMP;
        }
        if (read.ratio() >= 2 && read.before() != null && read.now() != null
                && read.now() - read.before() >= MIN_SCAN_INCREASE_MB_PER_SECOND) {
            return Type.SCAN;
        }
        return Type.UNKNOWN;
    }

    private String text(Type type, Interval s, Change qps, Change disk, Change read, Change temp, Minute lock,
                        List<SpikeQuery> top) {
        if (s.drop()) {
            return "요청이 " + times(qps.ratio()).replace("×", "배") + "로 줄었어요. 앱 서버나 네트워크를 확인하세요.";
        }
        StringBuilder text = new StringBuilder();
        if (type != Type.TRAFFIC && type != Type.UNKNOWN && qps.unchanged()) {
            text.append("트래픽은 그대로인데 ");
        }
        text.append(switch (type) {
            case TRAFFIC -> "요청이 " + increase(qps) + " 늘었어요.";
            case LOCK -> "직전에 락을 기다린 세션이 최대 " + lock.lockWaiters + "개 있었고, 가장 오래 "
                    + DashboardFormat.duration(lock.lockWaitSeconds) + " 기다렸어요. 락이 풀리면서 기다리던 쿼리가 한꺼번에 끝나 응답시간이 튀었어요.";
            case DISK -> "디스크 읽기가 " + increase(disk) + " 늘었어요.";
            case SCAN -> "DB가 읽는 양이 " + increase(read) + " 늘었어요(대부분 캐시).";
            case TEMP -> "임시 파일 쓰기가 " + increase(temp) + " 늘었어요.";
            case UNKNOWN -> "DB 지표에서는 원인을 찾지 못했어요. 앱 서버나 네트워크를 확인하세요.";
        });
        if (type != Type.UNKNOWN) {
            text.append(' ');
            if (top.isEmpty()) {
                text.append("특정 쿼리가 원인이 아니에요(전반적 부하 증가).");
            } else {
                SpikeQuery q = top.getFirst();
                text.append(q.user()).append("의 ").append(q.sql().split(" ", 2)[0].toUpperCase(Locale.ROOT)).append(" 쿼리가 ")
                        .append(q.shareLabel()).append("의 ").append(Math.round(q.share() * 100)).append("%를 차지해요.");
            }
        }
        if (type == Type.SCAN && !top.isEmpty()) {
            // 쓰기(INSERT·UPDATE·DELETE)도 힙·인덱스 페이지를 건드려 읽은 블록이 는다. 순차 스캔 안내는 조회일 때만
            boolean query = READ_VERBS.contains(top.getFirst().sql().split("[\\s(]", 2)[0].toUpperCase(Locale.ROOT));
            text.append(query ? " 인덱스를 타지 않고 테이블 전체를 읽는 조회(순차 스캔)일 수 있어요."
                    : " 쓰기 쿼리가 테이블·인덱스 페이지를 많이 건드린 것일 수 있어요.");
        }
        return text.toString();
    }

    private static String increase(Change c) {
        return Double.isInfinite(c.ratio()) ? "새로" : times(c.ratio()).replace("×", "배로");
    }

    private record QueryKey(long id, String user) {
    }

    private static final class QuerySum {
        double now;
        double before;
        String query;
    }

    /** 기여율 30% 이상이고 평소의 2배 이상이거나 새로 등장한 쿼리 */
    private List<SpikeQuery> queries(Interval s, Type type) {
        Instant from = trend.startOf(s.rise());
        Instant rangeEnd = trend.startOf(s.peak() + 1);
        Instant to = rangeEnd.plus(Duration.ofMinutes(1));
        Instant baseFrom = from.minus(Duration.ofMinutes(SpikeDetector.BASELINE));
        Map<QueryKey, QuerySum> sums = new HashMap<>();
        double total = 0;
        long nowMinutes = 0;
        long baseMinutes = 0;
        for (QueryDelta d : queryLoader.between(baseFrom, to)) {
            // at은 1분을 잰 끝 시각이라, 잰 구간의 가운데로 어느 분의 값인지 정한다
            Instant middle = d.at().minusSeconds(30);
            boolean inRange = !middle.isBefore(from) && middle.isBefore(rangeEnd);
            boolean inBase = !middle.isBefore(baseFrom) && middle.isBefore(from);
            if (!inRange && !inBase) {
                continue;
            }
            double v = type.metric.applyAsDouble(d);
            if (d.queryId() == QueryDelta.TOTAL) {
                total += inRange ? v : 0;
                nowMinutes += inRange ? 1 : 0;
                baseMinutes += inBase ? 1 : 0;
                continue;
            }
            QuerySum sum = sums.computeIfAbsent(new QueryKey(d.queryId(), d.username()), k -> new QuerySum());
            sum.query = d.query() == null ? sum.query : d.query();
            if (inRange) {
                sum.now += v;
            } else {
                sum.before += v;
            }
        }
        if (total <= 0 || nowMinutes == 0) {
            return List.of();
        }
        List<SpikeQuery> result = new ArrayList<>();
        List<Map.Entry<QueryKey, QuerySum>> sorted = sums.entrySet().stream()
                .sorted(Comparator.comparingDouble((Map.Entry<QueryKey, QuerySum> e) -> e.getValue().now).reversed()).toList();
        for (Map.Entry<QueryKey, QuerySum> e : sorted) {
            double share = Math.min(1, e.getValue().now / total);
            double usual = baseMinutes == 0 ? 0 : e.getValue().before / baseMinutes;
            double ratio = usual <= 0 ? 0 : e.getValue().now / nowMinutes / usual;
            if (share < QUERY_SHARE || result.size() == MAX_QUERIES || (usual > 0 && ratio < QUERY_RATIO)) {
                continue;
            }
            // 원문의 상수가 $n이라 그대로는 실측할 수 없다. 처리 방식이 정해질 때까지 fullSql을 주지 않는다
            result.add(new SpikeQuery(result.size() + 1, DashboardFormat.oneLine(e.getValue().query), null, null,
                    e.getKey().user(), usual <= 0 ? "새로 등장" : "평소 " + times(ratio), type.shareLabel, share));
        }
        return result;
    }

    private String range(Interval s, String dash) {
        return TIME.format(trend.startOf(s.start())) + dash + TIME.format(trend.startOf(s.end() + 1));
    }

    private static Double megabytes(Minute m, double bytes) {
        return m.perSecond(bytes / 1024 / 1024);
    }

    private static Double hitPercent(Minute m) {
        long all = m.blksHit + m.blksRead;
        return all > 0 ? Double.valueOf(m.blksHit * 100.0 / all) : null;
    }

    private static String times(double ratio) {
        return String.format(Locale.ROOT, "%.1f×", ratio);
    }

    /** 앞뒤 비교 한 줄. 앞 값이 없으면 비교하지 않는다. whole이면 정수로 적는다(세션 수, 초) */
    private record Change(String label, Double before, Double now, String unit, boolean whole) {

        Change(String label, Double before, Double now, String unit) {
            this(label, before, now, unit, false);
        }

        double ratio() {
            if (before == null || now == null) {
                return 1;
            }
            // 0에서 생긴 값은 배수를 정할 수 없어 크게 는 것으로 본다
            return before > 0 ? now / before : now > 0 ? Double.POSITIVE_INFINITY : 1;
        }

        boolean unchanged() {
            return ratio() < UNCHANGED && ratio() > 1 / UNCHANGED;
        }

        SpikeChange toDto() {
            String badge = before == null || now == null ? null : unchanged() ? "변화 없음"
                    : Double.isInfinite(ratio()) ? "새로 생김" : times(ratio());
            return new SpikeChange(label, format(before, ""), format(now, unit), badge, !unchanged());
        }

        private String format(Double v, String suffix) {
            return whole && v != null ? Math.round(v) + suffix : LoadTrend.number(v, suffix);
        }
    }
}
