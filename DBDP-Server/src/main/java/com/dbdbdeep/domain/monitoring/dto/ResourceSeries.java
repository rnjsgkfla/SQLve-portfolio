package com.dbdbdeep.domain.monitoring.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

/** 지표 하나의 시계열. 수집되지 않은 구간은 점이 없다(0으로 채우지 않음) */
public record ResourceSeries(
        @Schema(description = "cpu · memory · connections · disk_read") String metric,
        @Schema(description = "cores(CPU 코어 사용량) · bytes(메모리 PSS 합) · count") String unit,
        List<ResourcePoint> points,
        @Schema(description = "100% 기준. cpu는 CPU 한도(코어), memory는 메모리 한도(bytes), connections는 max_connections. "
                + "모르거나 없는 지표(disk_read)는 null", nullable = true) Double capacity,
        @Schema(description = "주의 기준값(capacity의 70%, 지표와 같은 단위). capacity가 없으면 null", nullable = true)
        Double warning) {

    /** 주의 기준 비율. 디자인의 '주의 70'과 맞춘다 */
    public static final double WARNING_RATIO = 0.7;

    public ResourceSeries(String metric, String unit, List<ResourcePoint> points, Double capacity) {
        this(metric, unit, points, capacity, capacity == null ? null : capacity * WARNING_RATIO);
    }

    public ResourceSeries(String metric, String unit, List<ResourcePoint> points) {
        this(metric, unit, points, null);
    }
}
