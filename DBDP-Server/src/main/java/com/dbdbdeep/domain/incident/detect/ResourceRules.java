package com.dbdbdeep.domain.incident.detect;

import com.dbdbdeep.domain.monitoring.dto.ResourcePoint;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Prometheus 자원 지표 → 걸린 규칙. 감지 창(sustainMinutes) 안의 점이 모두 기준 이상일 때만 연다.
 * 한도(limit)를 모르면 그 규칙은 보지 않는다.
 */
public final class ResourceRules {

    private ResourceRules() {
    }

    /**
     * @param cpu         CPU 사용 코어 시계열
     * @param cpuLimit    CPU 한도(코어). null이면 CPU 규칙 생략
     * @param memory      메모리 바이트 시계열
     * @param memoryLimit 메모리 한도(바이트). null이면 생략
     * @param connections 접속 수 시계열
     * @param maxConnections max_connections. null이면 생략
     * @param minPoints   감지 창에 있어야 할 최소 점 수(스크랩이 비면 판단하지 않음)
     */
    public static List<Firing> evaluate(IncidentDetectionProperties p, List<ResourcePoint> cpu, Double cpuLimit,
                                        List<ResourcePoint> memory, Double memoryLimit,
                                        List<ResourcePoint> connections, Double maxConnections, int minPoints,
                                        Exprs exprs) {
        List<Firing> out = new ArrayList<>();
        ratio(cpu, cpuLimit, minPoints).ifPresent(r -> {
            if (r >= p.cpuRatio()) {
                out.add(new Firing(DetectionRule.CPU, r >= p.cpuCritical() ? "critical" : "warning",
                        "postgres 프로세스 CPU가 %d분 동안 한도의 %s 이상".formatted(p.sustainMinutes(), percent(r)),
                        percent(r), exprs.cpu()));
            }
        });
        ratio(memory, memoryLimit, minPoints).ifPresent(r -> {
            if (r >= p.memoryRatio()) {
                out.add(new Firing(DetectionRule.MEMORY, r >= p.memoryCritical() ? "critical" : "warning",
                        "postgres 프로세스 메모리가 %d분 동안 한도의 %s 이상".formatted(p.sustainMinutes(), percent(r)),
                        percent(r), exprs.memory()));
            }
        });
        ratio(connections, maxConnections, minPoints).ifPresent(r -> {
            if (r >= p.connectionRatio()) {
                out.add(new Firing(DetectionRule.CONNECTIONS, r >= p.connectionCritical() ? "critical" : "warning",
                        "접속 수가 %d분 동안 max_connections의 %s 이상".formatted(p.sustainMinutes(), percent(r)),
                        percent(r), exprs.connections()));
            }
        });
        return out;
    }

    /** 감지 창의 최솟값 / 한도. 점이 모자라거나 한도가 없으면 빈 값 */
    static java.util.Optional<Double> ratio(List<ResourcePoint> points, Double limit, int minPoints) {
        if (limit == null || limit <= 0 || points == null || points.size() < minPoints) {
            return java.util.Optional.empty();
        }
        double min = points.stream().mapToDouble(ResourcePoint::value).min().orElse(0);
        return java.util.Optional.of(min / limit);
    }

    static String percent(double ratio) {
        return String.format(Locale.ROOT, "%.0f%%", ratio * 100);
    }

    /** 규칙마다 잰 PromQL(경보의 generatorURL에 넣는다) */
    public record Exprs(String cpu, String memory, String connections) {
    }
}
