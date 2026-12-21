package com.dbdbdeep.domain.toolsession.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 잘못된 도구 세션 요청(400) */
public class InvalidToolSessionException extends BusinessException {

    public InvalidToolSessionException(String message) {
        super(HttpStatus.BAD_REQUEST, "INVALID_TOOL_SESSION", message);
    }
}
