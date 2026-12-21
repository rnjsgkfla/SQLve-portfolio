package com.dbdbdeep.domain.schema.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 대상 DB 스키마 수집 실패(연결 끊김, 시간 초과 등) */
public class SchemaCollectException extends BusinessException {

    /** 503 */
    public SchemaCollectException(String message) {
        super(HttpStatus.SERVICE_UNAVAILABLE, "SCHEMA_COLLECT_FAILED", message);
    }
}
