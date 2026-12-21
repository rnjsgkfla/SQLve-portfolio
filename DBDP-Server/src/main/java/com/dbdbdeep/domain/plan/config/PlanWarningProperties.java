package com.dbdbdeep.domain.plan.config;

import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/** 경고 코드 기준값. 색 기준이 아니라 경고를 붙일지 정하는 값이다. */
@Validated
@ConfigurationProperties("plan.warning")
public record PlanWarningProperties(
        /** 실제/예상 행 수가 이 배수 이상 차이 나면 ROW_ESTIMATE_OFF */
        @DefaultValue("10") @Min(2) double rowEstimateFactor,
        /** Seq Scan이 이 행 수 이상 읽으면 SEQ_SCAN_LARGE */
        @DefaultValue("100000") @Min(1) long seqScanLargeRows,
        /** 버린 행이 남은 행의 이 배수 이상이면 ROWS_REMOVED_HIGH */
        @DefaultValue("10") @Min(2) double rowsRemovedFactor,
        /** 행 수 비교 경고는 이 행 수 이상일 때만 붙임(작은 값의 잡음 방지) */
        @DefaultValue("100") @Min(0) long minRows
) {

    /** 테스트와 기본 설정용 기본값 */
    public static PlanWarningProperties defaults() {
        return new PlanWarningProperties(10, 100_000, 10, 100);
    }
}
