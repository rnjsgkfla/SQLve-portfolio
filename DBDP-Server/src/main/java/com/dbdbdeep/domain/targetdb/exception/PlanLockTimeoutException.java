package com.dbdbdeep.domain.targetdb.exception;

/**
 * 다른 작업(DDL, VACUUM FULL 등)이 테이블을 잠그고 있어 lock_timeout 안에 잠금을 얻지 못함(SQLState 55P03).
 * 시간 초과의 한 종류라 파이프라인은 실측 단계만 SKIPPED 처리하고 분석을 계속한다.
 */
public class PlanLockTimeoutException extends PlanTimeoutException {

    /** 잠금 대기 상한은 연결 옵션(connection.lock-timeout)이라 메시지에 넣지 않는다 */
    public PlanLockTimeoutException() {
        super("PLAN_LOCK_TIMEOUT", "다른 작업이 테이블을 잠그고 있어 기다리지 않고 멈췄습니다.");
    }
}
