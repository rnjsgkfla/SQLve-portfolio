package com.dbdbdeep.domain.dashboard.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

public class InvalidRangeException extends BusinessException {

    public InvalidRangeException(String message) {
        super(HttpStatus.BAD_REQUEST, "INVALID_RANGE", message);
    }
}
