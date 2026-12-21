package com.dbdbdeep.domain.history.service;

import java.time.Duration;
import java.time.Instant;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/** Query Check 이력(#126)의 보관 기간 정리. 매시 한 번, 수집과 같이 dashboard.sampling.enabled로 끈다 */
@Component
@ConditionalOnProperty(name = "dashboard.sampling.enabled", havingValue = "true", matchIfMissing = true)
public class HistoryRetention {

    static final Duration KEEP = Duration.ofDays(7);

    private final LockWaitStore lockWaits;
    private final TableSampleStore tables;
    private final WatchedQueryStore watched;
    private final QueryStatementStore statements;

    public HistoryRetention(LockWaitStore lockWaits, TableSampleStore tables, WatchedQueryStore watched,
                            QueryStatementStore statements) {
        this.lockWaits = lockWaits;
        this.tables = tables;
        this.watched = watched;
        this.statements = statements;
    }

    // 수집(0·5·10·20·25·40·55초)과 겹치지 않게 매시 0분 30초
    @Scheduled(cron = "30 0 * * * *")
    void cleanUp() {
        Instant before = Instant.now().minus(KEEP);
        lockWaits.deleteBefore(before);
        tables.deleteBefore(before);
        watched.deleteExpired();
        // 쿼리 문장 목록(#159)은 마지막으로 본 지 7일이 지나면 지운다
        statements.deleteBefore(before);
    }
}
