package com.dbdbdeep.domain.toolsession.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 내부 API 인증 실패(401) */
public class InvalidServiceKeyException extends BusinessException {

    public InvalidServiceKeyException() {
        super(HttpStatus.UNAUTHORIZED, "INVALID_SERVICE_KEY", "X-Service-Key가 없거나 맞지 않습니다.");
    }
}
