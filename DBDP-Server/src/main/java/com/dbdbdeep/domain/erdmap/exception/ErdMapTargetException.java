package com.dbdbdeep.domain.erdmap.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 대상 DB의 메모리 설정(shared_buffers)을 읽지 못했다 */
public class ErdMapTargetException extends BusinessException {

    public ErdMapTargetException() {
        super(HttpStatus.SERVICE_UNAVAILABLE, "TARGET_DB_UNAVAILABLE", "대상 DB의 설정을 읽을 수 없습니다.");
    }
}
