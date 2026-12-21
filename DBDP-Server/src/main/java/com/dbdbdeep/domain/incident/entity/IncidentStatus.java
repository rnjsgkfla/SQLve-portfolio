package com.dbdbdeep.domain.incident.entity;

/**
 * 운영 진단 상태. 접수와 동시에 에이전트에 보내므로 PENDING이 없다.
 * SKIPPED는 자동 감지 장애에서 진단을 부르지 않은 경우(상한·다른 진단 진행 중·에이전트 미설정, #109)
 */
public enum IncidentStatus {
    RUNNING, DONE, FAILED, CANCELLED, SKIPPED;

    public boolean finished() {
        return this != RUNNING;
    }
}
