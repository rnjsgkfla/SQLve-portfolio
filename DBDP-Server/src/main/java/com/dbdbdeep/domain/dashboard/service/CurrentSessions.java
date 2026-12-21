package com.dbdbdeep.domain.dashboard.service;

import java.util.List;

/** 어느 시점의 세션 상태. 시간은 초 */
public record CurrentSessions(String database, List<Running> slow, List<Blocked> blocked, List<Idle> idle) {

    /** 오래 실행 중인 세션. app은 application_name, 설정하지 않았으면 null */
    public record Running(int pid, String user, String app, boolean maintenance, String waitEventType, double seconds,
                   String query, boolean truncated) {
    }

    /** 락을 기다리는 세션과 그것을 막는 세션 한 쌍. 막는 세션의 정보를 볼 수 없으면 blockerUser가 null. app은 application_name */
    public record Blocked(int pid, String user, String app, String state, double waitSeconds, String table,
                   int blockerPid, String blockerUser, String blockerApp, String blockerState, double blockerSeconds) {
    }

    /** 트랜잭션을 열어 두고 아무것도 하지 않는 세션. user는 앱 이름, 없으면 계정. seconds는 트랜잭션 경과 시간 */
    public record Idle(int pid, String user, double seconds) {
    }
}
