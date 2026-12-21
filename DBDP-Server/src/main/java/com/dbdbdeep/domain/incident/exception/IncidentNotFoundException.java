package com.dbdbdeep.domain.incident.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

public class IncidentNotFoundException extends BusinessException {

    public IncidentNotFoundException() {
        super(HttpStatus.NOT_FOUND, "INCIDENT_NOT_FOUND", "운영 진단을 찾을 수 없습니다.");
    }
}
