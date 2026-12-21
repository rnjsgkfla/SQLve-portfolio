package com.dbdbdeep.domain.incident.detect;

/**
 * 자동 감지 규칙(#109). alertname은 Monitoring에 보내는 Alertmanager 형식 경보의 labels.alertname이다.
 * 자원 규칙은 Prometheus, 세션 규칙은 대상 DB pg_stat_activity를 본다.
 */
public enum DetectionRule {
    /** postgres 프로세스 CPU가 컨테이너 한도의 일정 비율 이상으로 이어짐 */
    CPU("DbdpPostgresHighCpu"),
    /** postgres 프로세스 메모리(PSS)가 한도의 일정 비율 이상으로 이어짐 */
    MEMORY("DbdpPostgresHighMemory"),
    /** 접속 수가 max_connections의 일정 비율 이상으로 이어짐 */
    CONNECTIONS("DbdpPostgresTooManyConnections"),
    /** 락을 일정 시간 이상 기다리는 세션이 있음 */
    LOCK_WAIT("DbdpPostgresLockWait"),
    /** 트랜잭션을 열어 두고 일정 시간 이상 방치한 세션이 있음 */
    IDLE_TRANSACTION("DbdpPostgresIdleInTransaction"),
    /** 1초 이상 실행 중인 쿼리가 여러 개인 상태가 이어짐 */
    SLOW_QUERIES("DbdpPostgresSlowQueries");

    private final String alertName;

    DetectionRule(String alertName) {
        this.alertName = alertName;
    }

    public String alertName() {
        return alertName;
    }
}
