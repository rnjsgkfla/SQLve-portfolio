package com.dbdbdeep.domain.pipeline.entity;

/** 단계 하나의 상태. SKIPPED는 실측 시간 초과처럼 건너뛰고 분석을 계속하는 경우. */
public enum StageStatus {
    STARTED,
    DONE,
    FAILED,
    SKIPPED
}
