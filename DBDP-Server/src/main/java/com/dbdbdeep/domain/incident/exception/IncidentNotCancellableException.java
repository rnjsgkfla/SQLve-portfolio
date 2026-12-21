package com.dbdbdeep.domain.incident.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

public class IncidentNotCancellableException extends BusinessException {

    public IncidentNotCancellableException() {
        super(HttpStatus.CONFLICT, "INCIDENT_NOT_CANCELLABLE", "이미 끝난 운영 진단은 취소할 수 없습니다.");
    }
}
