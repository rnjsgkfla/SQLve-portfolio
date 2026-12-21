package com.dbdbdeep.domain.targetdb.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 안전 검사를 통과하지 못한 SQL. 400으로 응답한다. */
public class UnsafeSqlException extends BusinessException {

    private final UnsafeSqlReason reason;

    /** 사유의 기본 메시지로 생성 */
    public UnsafeSqlException(UnsafeSqlReason reason) {
        this(reason, reason.getDefaultMessage());
    }

    /** 메시지 직접 지정 */
    public UnsafeSqlException(UnsafeSqlReason reason, String message) {
        super(HttpStatus.BAD_REQUEST, reason.getCode(), message);
        this.reason = reason;
    }

    /** 거부 사유 */
    public UnsafeSqlReason getReason() {
        return reason;
    }
}
