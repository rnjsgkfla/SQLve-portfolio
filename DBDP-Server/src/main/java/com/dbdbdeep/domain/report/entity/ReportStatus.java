package com.dbdbdeep.domain.report.entity;

/** 보고서 화면 상태. 내보내기 전(자동 생성만 된 보고서)은 null */
public enum ReportStatus {
    /** 요청 전 */
    DRAFT,
    /** 승인 대기(후보 있음) */
    PENDING,
    /** 튜닝 대기(후보 없음) */
    TUNING_REQUESTED,
    HOLD, REJECTED, APPROVED, NO_ACTION, TUNING_STARTED;

    /** DBA 결정을 기다리는 상태 */
    public boolean waiting() {
        return this == PENDING || this == TUNING_REQUESTED;
    }
}
