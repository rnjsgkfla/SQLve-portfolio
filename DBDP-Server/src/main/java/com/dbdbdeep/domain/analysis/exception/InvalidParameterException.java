package com.dbdbdeep.domain.analysis.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 허용하지 않는 요청 파라미터 값 */
public class InvalidParameterException extends BusinessException {

    /** 400 */
    public InvalidParameterException(String message) {
        super(HttpStatus.BAD_REQUEST, "INVALID_PARAMETER", message);
    }
}
