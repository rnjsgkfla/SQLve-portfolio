package com.dbdbdeep.domain.dashboard.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 대상 DB에 접속하지 못했거나 통계 뷰를 읽지 못했다 */
public class TargetDbUnavailableException extends BusinessException {

    public TargetDbUnavailableException() {
        super(HttpStatus.SERVICE_UNAVAILABLE, "TARGET_DB_UNAVAILABLE", "대상 DB의 지표를 읽을 수 없습니다.");
    }
}
