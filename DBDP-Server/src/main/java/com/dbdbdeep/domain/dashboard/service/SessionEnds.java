package com.dbdbdeep.domain.dashboard.service;

/**
 * 로그 없이 셀 수 있는 비정상 종료 사건의 누적값(pg_stat_database, #85 ②).
 *
 * @param deadlocks 데드락
 * @param fatal     오류로 끊긴 세션(sessions_fatal)
 * @param killed    관리자가 강제로 끊은 세션(sessions_killed)
 * @param abandoned 클라이언트 연결이 끊어진 세션(sessions_abandoned)
 */
public record SessionEnds(long deadlocks, long fatal, long killed, long abandoned) {

    static final SessionEnds NONE = new SessionEnds(0, 0, 0, 0);

    /** 이전 값부터 늘어난 값. 줄었으면(통계 초기화) 그 항목은 0 */
    SessionEnds since(SessionEnds before) {
        return new SessionEnds(Math.max(0, deadlocks - before.deadlocks), Math.max(0, fatal - before.fatal),
                Math.max(0, killed - before.killed), Math.max(0, abandoned - before.abandoned));
    }

    SessionEnds plus(SessionEnds other) {
        return new SessionEnds(deadlocks + other.deadlocks, fatal + other.fatal,
                killed + other.killed, abandoned + other.abandoned);
    }

    long total() {
        return deadlocks + fatal + killed + abandoned;
    }
}
