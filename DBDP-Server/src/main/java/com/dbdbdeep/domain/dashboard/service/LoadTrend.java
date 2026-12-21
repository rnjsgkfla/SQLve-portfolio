package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.Chart;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.Series;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.Spike;
import com.dbdbdeep.domain.dashboard.dto.DashboardOverview.Tick;
import java.time.Duration;
import java.time.Instant;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.function.Function;

/** 최근 24시간의 1분 값(설계 문서 8장). 마지막 분은 아직 다 모이지 않은 지금 분의 바로 앞이다 */
final class LoadTrend {

    static final int MINUTES = 24 * 60;

    private final Instant start;
    private final Minute[] minutes;

    /** 1분의 변화량. 수집이 안 됐으면 seconds가 0. 락 대기 두 값은 잰 순간의 값이라 합치면 최댓값이다 */
    static final class Minute {
        double seconds;
        long calls;
        double execMs;
        long commits;
        long blksRead;
        long blksHit;
        long tempBytes;
        int lockWaiters;
        double lockWaitSeconds;

        void add(Minute m) {
            seconds += m.seconds;
            calls += m.calls;
            execMs += m.execMs;
            commits += m.commits;
            blksRead += m.blksRead;
            blksHit += m.blksHit;
            tempBytes += m.tempBytes;
            lockWaiters = Math.max(lockWaiters, m.lockWaiters);
            lockWaitSeconds = Math.max(lockWaitSeconds, m.lockWaitSeconds);
        }

        Double qps() {
            return perSecond(calls);
        }

        Double tps() {
            return perSecond(commits);
        }

        /** 끝난 SQL이 없으면 null */
        Double responseMs() {
            return calls > 0 ? Double.valueOf(execMs / calls) : null;
        }

        Double perSecond(double v) {
            return seconds > 0 ? Double.valueOf(v / seconds) : null;
        }
    }

    private LoadTrend(Instant start, Minute[] minutes) {
        this.start = start;
        this.minutes = minutes;
    }

    /** 24시간 추이의 시작 시각 */
    static Instant startFor(Instant now) {
        return Instant.ofEpochSecond(now.getEpochSecond() / 60 * 60).minus(Duration.ofMinutes(MINUTES));
    }

    static LoadTrend of(List<LoadSample> samples, Instant now) {
        Instant start = startFor(now);
        Minute[] minutes = new Minute[MINUTES];
        Arrays.setAll(minutes, i -> new Minute());
        for (int i = 1; i < samples.size(); i++) {
            LoadSample before = samples.get(i - 1);
            LoadSample s = samples.get(i);
            // 변화는 두 시점의 한가운데가 속한 분에 넣는다. 수집 시각이 조금 밀려도 한 분에 한 번씩 들어간다
            Duration gap = Duration.between(before.counters().at(), s.counters().at());
            Instant middle = before.counters().at().plus(gap.dividedBy(2));
            long index = Math.floorDiv(Duration.between(start, middle).toSeconds(), 60L);
            if (!s.continues(before) || index < 0 || index >= MINUTES) {
                continue;
            }
            Minute m = new Minute();
            m.seconds = gap.toNanos() / 1e9;
            m.calls = s.counters().calls() - before.counters().calls();
            m.execMs = s.counters().execMs() - before.counters().execMs();
            m.commits = Math.max(0, s.counters().commits() - before.counters().commits());
            m.blksRead = s.blksRead() - before.blksRead();
            m.blksHit = s.blksHit() - before.blksHit();
            m.tempBytes = s.tempBytes() - before.tempBytes();
            m.lockWaiters = s.lockWaiters();
            m.lockWaitSeconds = s.lockWaitSeconds();
            minutes[(int) index].add(m);
        }
        return new LoadTrend(start, minutes);
    }

    Minute minute(int index) {
        return minutes[index];
    }

    Instant startOf(int index) {
        return start.plus(Duration.ofMinutes(index));
    }

    /** [from, to)의 합 */
    Minute sum(int from, int to) {
        Minute sum = new Minute();
        for (int i = Math.max(0, from); i < Math.min(MINUTES, to); i++) {
            sum.add(minutes[i]);
        }
        return sum;
    }

    Chart responseTime(List<Spike> spikes) {
        List<Double> points = points(Minute::responseMs);
        double max = niceMax(points);
        return new Chart("응답시간 (평균)", "ms", max, yTicks(max, " ms"), xTicks(), List.of("평균", "구간 최대"),
                // 평균은 1분 평균의 평균이 아니라 전체 실행 시간 / 전체 실행 횟수
                List.of(new Series("avg", "평균", "brand", true, points,
                        List.of(number(sum(0, MINUTES).responseMs(), " ms"), number(peak(points), " ms")))),
                spikes);
    }

    Chart traffic(List<Spike> spikes) {
        List<Double> qps = points(Minute::qps);
        List<Double> tps = points(Minute::tps);
        List<Double> both = new ArrayList<>(qps);
        both.addAll(tps);
        double max = niceMax(both);
        Minute all = sum(0, MINUTES);
        return new Chart("트래픽 (QPS / TPS)", "/s", max, yTicks(max, ""), xTicks(), List.of("평균", "최대"),
                List.of(new Series("qps", "QPS (쿼리/s)", "ink", false, qps, List.of(number(all.qps(), ""), number(peak(qps), ""))),
                        new Series("tps", "TPS (tx/s)", "brand", true, tps, List.of(number(all.tps(), ""), number(peak(tps), "")))),
                spikes);
    }

    private List<Double> points(Function<Minute, Double> value) {
        List<Double> points = new ArrayList<>();
        for (Minute m : minutes) {
            Double v = value.apply(m);
            points.add(v == null ? null : Double.valueOf(Math.round(v * 10) / 10.0));
        }
        return points;
    }

    /** 서울 시각 0·6·12·18시 */
    private List<Tick> xTicks() {
        List<Tick> ticks = new ArrayList<>();
        for (int i = 0; i < MINUTES; i++) {
            ZonedDateTime t = startOf(i).atZone(DashboardService.SEOUL);
            if (t.getMinute() == 0 && t.getHour() % 6 == 0) {
                ticks.add(new Tick(String.format(Locale.ROOT, "%02d:00", t.getHour()), at(i)));
            }
        }
        return ticks;
    }

    /** 가로 위치 비율. 화면은 비율을 점 번호(0 ~ 점 수 - 1)로 되돌린다 */
    static double at(int index) {
        return Math.round(index * 100_000.0 / (MINUTES - 1)) / 100_000.0;
    }

    static List<String> yTicks(double max, String unit) {
        return java.util.stream.IntStream.rangeClosed(0, 4)
                .mapToObj(i -> tick(max * (4 - i) / 4) + unit).toList();
    }

    private static String tick(double v) {
        return v == Math.rint(v) ? String.format(Locale.ROOT, "%,d", (long) v) : String.valueOf(Math.round(v * 100) / 100.0);
    }

    /** 최대값을 덮는 1·2·4·6·8 × 10^n. 값이 없으면 1 */
    static double niceMax(List<Double> points) {
        Double peak = peak(points);
        if (peak == null || peak <= 0) {
            return 1;
        }
        double unit = Math.pow(10, Math.floor(Math.log10(peak)));
        for (double step : new double[] {1, 2, 4, 6, 8, 10}) {
            if (peak <= unit * step) {
                return unit * step;
            }
        }
        return unit * 10;
    }

    private static Double peak(List<Double> points) {
        return points.stream().filter(Objects::nonNull).max(Double::compare).orElse(null);
    }

    static String number(Double v, String unit) {
        if (v == null) {
            return "-";
        }
        return (v >= 10 ? String.format(Locale.ROOT, "%,d", Math.round(v)) : String.format(Locale.ROOT, "%.1f", v)) + unit;
    }
}
