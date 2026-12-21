package com.dbdbdeep.domain.dashboard.service;

import java.time.Instant;

/** 1분 동안 한 쿼리가 늘린 값. at은 잰 끝 시각, queryId가 0이면 전체 합계. blksHit는 캐시에서 읽은 블록 */
public record QueryDelta(Instant at, long queryId, String username, String query,
                         long calls, double execMs, long blksRead, long blksHit) {

    static final long TOTAL = 0;

    QueryDelta withQuery(String text) {
        return new QueryDelta(at, queryId, username, text, calls, execMs, blksRead, blksHit);
    }

    /** 읽은 블록 전체(디스크 + 캐시) */
    double blocks() {
        return blksRead + blksHit;
    }
}
