package com.dbdbdeep.domain.monitoring.dto;

import java.time.Instant;
import java.util.List;

/** 대상 DB 자원 시계열 */
public record ResourcesResponse(Instant from, Instant to, long stepSeconds, List<ResourceSeries> series,
        @io.swagger.v3.oas.annotations.media.Schema(description = "실시간 지표(#110): 이 시각 앞의 점은 1분 수집으로 채운 1분 평균이다. "
                + "모두 2초 수집이거나 다른 지표면 null", nullable = true) Instant minuteResolutionUntil) {

    public ResourcesResponse(Instant from, Instant to, long stepSeconds, List<ResourceSeries> series) {
        this(from, to, stepSeconds, series, null);
    }
}
