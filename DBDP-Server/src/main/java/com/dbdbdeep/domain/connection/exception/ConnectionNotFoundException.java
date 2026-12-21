package com.dbdbdeep.domain.connection.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 등록되지 않은 연결 */
public class ConnectionNotFoundException extends BusinessException {

    /** 404 */
    public ConnectionNotFoundException() {
        super(HttpStatus.NOT_FOUND, "CONNECTION_NOT_FOUND", "등록되지 않은 DB 연결입니다.");
    }
}
