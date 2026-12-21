package com.dbdbdeep.domain.monitoring.dto;

import java.time.Instant;

/** 시계열 한 점 */
public record ResourcePoint(Instant time, double value) {
}
