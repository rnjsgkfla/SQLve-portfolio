package com.dbdbdeep.domain.connection.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 진행 중인 분석이나 해결되지 않은 장애가 있어 연결을 지울 수 없음(#206) */
public class ConnectionInUseException extends BusinessException {

    public ConnectionInUseException(String reason) {
        super(HttpStatus.CONFLICT, "CONNECTION_IN_USE", reason + " 끝난 뒤 다시 삭제하세요.");
    }
}
