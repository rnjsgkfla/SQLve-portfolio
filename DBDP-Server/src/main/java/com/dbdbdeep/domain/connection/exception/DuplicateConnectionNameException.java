package com.dbdbdeep.domain.connection.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 같은 이름의 연결이 이미 있음 */
public class DuplicateConnectionNameException extends BusinessException {

    /** 409 */
    public DuplicateConnectionNameException(String name) {
        super(HttpStatus.CONFLICT, "CONNECTION_NAME_DUPLICATE", "이미 같은 이름의 연결이 있습니다: " + name);
    }
}
