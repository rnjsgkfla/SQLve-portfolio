package com.dbdbdeep.domain.dashboard.service;

import java.time.Duration;

/**
 * 저장하는 누적 카운터 한 점. lockWaiters·lockWaitSeconds는 누적이 아니라 잰 순간에 락을 기다리던 세션 수와
 * 그중 가장 오래 기다린 시간(초)이다(#77). ends는 데드락·비정상 세션 종료의 누적값이다(#85 ②).
 */
public record LoadSample(LoadCounters counters, long blksRead, long blksHit, long tempBytes,
                         int lockWaiters, double lockWaitSeconds, SessionEnds ends) {

    public LoadSample(LoadCounters counters, long blksRead, long blksHit, long tempBytes) {
        this(counters, blksRead, blksHit, tempBytes, 0, 0);
    }

    public LoadSample(LoadCounters counters, long blksRead, long blksHit, long tempBytes,
                      int lockWaiters, double lockWaitSeconds) {
        this(counters, blksRead, blksHit, tempBytes, lockWaiters, lockWaitSeconds, SessionEnds.NONE);
    }

    /** 수집이 이보다 오래 끊기면 그 사이는 계산하지 않는다 */
    static final Duration MAX_GAP = Duration.ofSeconds(90);

    boolean continues(LoadSample previous) {
        return counters.continues(previous.counters)
                && Duration.between(previous.counters.at(), counters.at()).compareTo(MAX_GAP) <= 0
                && blksRead >= previous.blksRead && blksHit >= previous.blksHit && tempBytes >= previous.tempBytes;
    }
}
