package com.dbdbdeep.domain.monitoring.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** Prometheus 주소가 없거나 응답하지 않는다 */
public class MonitoringUnavailableException extends BusinessException {

    public MonitoringUnavailableException(String message) {
        super(HttpStatus.SERVICE_UNAVAILABLE, "MONITORING_UNAVAILABLE", message);
    }
}
