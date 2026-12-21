package com.dbdbdeep.domain.dashboard.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 고른 시각 근처에 저장한 세션 스냅샷이 없다(수집 전·7일 지남·접속 실패) */
public class SessionSnapshotNotFoundException extends BusinessException {

    public SessionSnapshotNotFoundException() {
        super(HttpStatus.NOT_FOUND, "SESSION_SNAPSHOT_NOT_FOUND", "그 시각에 저장한 세션 기록이 없습니다.");
    }
}
