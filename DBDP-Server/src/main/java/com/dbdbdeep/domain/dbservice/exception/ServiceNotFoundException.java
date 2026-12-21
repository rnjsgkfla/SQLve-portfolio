package com.dbdbdeep.domain.dbservice.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

public class ServiceNotFoundException extends BusinessException {

    public ServiceNotFoundException() {
        super(HttpStatus.NOT_FOUND, "SERVICE_NOT_FOUND", "서비스를 찾을 수 없습니다.");
    }
}
