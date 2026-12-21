package com.dbdbdeep.domain.notification.entity;

/** 알림 종류(#108) */
public enum NotificationKind {
    /** 개발자가 보고서 검토를 요청함 → DBA 전원 */
    REPORT_REQUESTED,
    /** 개발자가 요청을 취소함 → DBA 전원 */
    REPORT_REQUEST_CANCELLED,
    /** DBA가 결정함(승인·반려·보류 등) → 요청한 개발자 */
    REPORT_DECIDED,
    /** 장애 자동 감지 → DBA 전원 */
    INCIDENT_DETECTED,
    /** 장애 진단 보고서가 받은 함에 들어옴 → DBA 전원 */
    INCIDENT_REPORT_READY,
    /** 장애 회복 → DBA 전원 */
    INCIDENT_RESOLVED
}
