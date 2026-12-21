package com.dbdbdeep.domain.auth.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 사번이 없거나, 비밀번호가 틀렸거나, 비활성 계정. 어느 쪽인지 알려 주지 않는다 */
public class InvalidCredentialsException extends BusinessException {

    public InvalidCredentialsException() {
        super(HttpStatus.UNAUTHORIZED, "INVALID_CREDENTIALS", "사번 또는 비밀번호가 올바르지 않습니다.");
    }
}
