package com.dbdbdeep.domain.dbservice.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 같은 이름의 서비스가 이미 있음 */
public class DuplicateServiceNameException extends BusinessException {

    public DuplicateServiceNameException(String name) {
        super(HttpStatus.CONFLICT, "SERVICE_NAME_DUPLICATE", "이미 같은 이름의 서비스가 있습니다: " + name);
    }
}
