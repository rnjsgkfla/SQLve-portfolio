package com.dbdbdeep.domain.monitoring.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 이 연결의 서버는 자원을 수집하지 않는다. 다른 서버의 값을 대신 보여 주지 않는다 */
public class MonitoringNotCollectedException extends BusinessException {

    public MonitoringNotCollectedException() {
        super(HttpStatus.NOT_FOUND, "MONITORING_NOT_COLLECTED", "이 연결의 서버는 자원 지표를 수집하지 않습니다.");
    }
}
