package com.dbdbdeep.domain.toolsession.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 내부 API 키가 설정되지 않았을 때(503) */
public class InternalApiDisabledException extends BusinessException {

    public InternalApiDisabledException(String property) {
        super(HttpStatus.SERVICE_UNAVAILABLE, "INTERNAL_API_DISABLED", "내부 API가 설정되지 않았습니다(" + property + ").");
    }
}
