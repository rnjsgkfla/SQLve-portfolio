package com.dbdbdeep.domain.analysis.entity;

/** 분석 요청의 진행 상태. */
public enum AnalysisStatus {
    PENDING,
    RUNNING,
    DONE,
    FAILED,
    /** 사용자가 취소함 */
    CANCELLED
}
