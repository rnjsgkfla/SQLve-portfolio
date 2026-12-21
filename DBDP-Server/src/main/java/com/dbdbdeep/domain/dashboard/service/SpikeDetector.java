package com.dbdbdeep.domain.dashboard.service;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.function.IntPredicate;

/** 튄 구간 판정(설계 문서 1-1). 1분 값과 직전 30분의 중앙값·MAD만 쓴다 */
final class SpikeDetector {

    static final int BASELINE = 30;
    private static final double RATIO = 2;
    private static final double SINGLE_RATIO = 3;
    private static final double DROP_RATIO = 0.5;
    private static final double MAD_TIMES = 5;
    /** 기준값과 비슷하다고 보는 폭 */
    private static final double NEAR = 1.2;
    private static final int END_AFTER = 3;
    private static final int MERGE_WITHIN = 10;
    /** 직전 30분 중 이만큼은 수집돼 있어야 기준값을 믿는다 */
    private static final int MIN_BASELINE = 20;

    /**
     * 튄 구간. 값은 모두 분 번호
     *
     * @param start   첫 번째 튄 분
     * @param end     마지막 튄 분
     * @param rise    이상이 시작된 분(기준값 근처를 벗어난 첫 분)
     * @param peak    최댓값(급감이면 최솟값)인 분
     * @param ongoing 아직 회복하지 않음
     */
    record Interval(int start, int end, int rise, int peak, double base, boolean drop, boolean ongoing) {
    }

    private final Double[] values;
    private final IntPredicate enough;
    private final boolean drop;

    private SpikeDetector(Double[] values, IntPredicate enough, boolean drop) {
        this.values = values;
        this.enough = enough;
        this.drop = drop;
    }

    /**
     * @param enough 그 분의 표본이 충분한지(응답시간은 30건 이상)
     * @param drop   true면 급감을 찾는다
     */
    static List<Interval> find(Double[] values, IntPredicate enough, boolean drop) {
        return new SpikeDetector(values, enough, drop).run();
    }

    private List<Interval> run() {
        List<Interval> found = new ArrayList<>();
        int i = BASELINE;
        while (i < values.length) {
            Baseline b = baseline(i);
            if (b == null || !hot(i, b, RATIO) || !(hot(i, b, SINGLE_RATIO) || nextHot(i, b))) {
                i++;
                continue;
            }
            // 구간 동안 기준값은 시작 시점 값으로 고정한다
            int end = i;
            int normal = 0;
            int j = i + 1;
            for (; j < values.length && normal < END_AFTER; j++) {
                if (values[j] == null) {
                    continue;
                }
                if (hot(j, b, RATIO)) {
                    end = j;
                    normal = 0;
                } else {
                    normal++;
                }
            }
            merge(found, interval(i, end, b.median(), normal < END_AFTER));
            i = j;
        }
        return found;
    }

    /** 1분만 튀면 3배가 필요하지만, 이어서 또 튀면 2배로 충분하다. 급감은 배수 조건이 하나라 늘 참이다 */
    private boolean nextHot(int i, Baseline b) {
        if (drop) {
            return true;
        }
        return i + 1 < values.length && values[i + 1] != null && hot(i + 1, b, RATIO);
    }

    private boolean hot(int i, Baseline b, double ratio) {
        Double v = values[i];
        if (v == null || !enough.test(i) || b.median() <= 0) {
            return false;
        }
        boolean far = drop ? v <= b.median() * DROP_RATIO : v >= b.median() * ratio;
        return far && (b.mad() == 0 || Math.abs(v - b.median()) >= b.mad() * MAD_TIMES);
    }

    private Interval interval(int start, int end, double base, boolean ongoing) {
        int peak = start;
        for (int i = start; i <= end; i++) {
            if (values[i] != null && (drop ? values[i] < values[peak] : values[i] > values[peak])) {
                peak = i;
            }
        }
        int rise = start;
        while (rise > 0 && start - rise < BASELINE && values[rise - 1] != null && away(values[rise - 1], base)) {
            rise--;
        }
        return new Interval(start, end, rise, peak, base, drop, ongoing);
    }

    private boolean away(double v, double base) {
        return drop ? v <= base / NEAR : v >= base * NEAR;
    }

    /** 끝난 지 10분 안에 다시 시작하면 한 구간이다. 기준값은 앞 구간 것을 쓴다 */
    private void merge(List<Interval> found, Interval next) {
        Interval last = found.isEmpty() ? null : found.getLast();
        if (last == null || next.start() - last.end() > MERGE_WITHIN) {
            found.add(next);
            return;
        }
        double a = values[last.peak()];
        double b = values[next.peak()];
        int peak = (drop ? b < a : b > a) ? next.peak() : last.peak();
        found.set(found.size() - 1, new Interval(last.start(), next.end(), last.rise(), peak, last.base(), drop, next.ongoing()));
    }

    private record Baseline(double median, double mad) {
    }

    private Baseline baseline(int i) {
        double[] window = Arrays.stream(values, i - BASELINE, i).filter(Objects::nonNull).mapToDouble(v -> v).sorted().toArray();
        if (window.length < MIN_BASELINE) {
            return null;
        }
        double median = median(window);
        double mad = median(Arrays.stream(window).map(v -> Math.abs(v - median)).sorted().toArray());
        return new Baseline(median, mad);
    }

    private static double median(double[] sorted) {
        int n = sorted.length;
        return n % 2 == 1 ? sorted[n / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    }
}
