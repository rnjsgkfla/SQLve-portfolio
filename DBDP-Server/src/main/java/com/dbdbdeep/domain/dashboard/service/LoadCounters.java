package com.dbdbdeep.domain.dashboard.service;

import java.time.Instant;

/**
 * 어느 시점의 누적 카운터. 두 시점의 차이로 부하를 계산한다.
 *
 * @param at     대상 DB 시각
 * @param source 카운터의 출처(서버 기동 시각 + DB oid). 다르면 다른 서버이거나 재기동했으므로 차이를 계산하지 않는다
 * @param calls  끝난 SQL 실행 횟수(pg_stat_statements)
 * @param execMs 끝난 SQL의 실행 시간 합
 * @param xacts  커밋 수(pg_stat_database). 설계 문서(dashboard-spike-cause 8-2)대로 롤백은 세지 않고, 병렬 작업자의 커밋은 뺀다(PostgreSQL 18 이상)
 */
public record LoadCounters(Instant at, String source, long calls, double execMs, long commits) {

    /**
     * 이 시점까지의 변화량을 믿을 수 있는지. 통계가 초기화되면 값이 줄어든다.
     * commits는 작업자 수와 커밋 수가 다른 순간에 반영돼 잠깐 줄 수 있어 보지 않는다.
     */
    boolean continues(LoadCounters previous) {
        return source.equals(previous.source) && at.isAfter(previous.at)
                && calls >= previous.calls && execMs >= previous.execMs;
    }
}
