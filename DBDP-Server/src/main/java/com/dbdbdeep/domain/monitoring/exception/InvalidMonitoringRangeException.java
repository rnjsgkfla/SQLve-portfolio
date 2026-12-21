package com.dbdbdeep.domain.monitoring.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** range·step 형식이 틀렸거나 허용 범위를 벗어났다 */
public class InvalidMonitoringRangeException extends BusinessException {

    public InvalidMonitoringRangeException(String message) {
        super(HttpStatus.BAD_REQUEST, "INVALID_MONITORING_RANGE", message);
    }
}
