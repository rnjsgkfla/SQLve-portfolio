package com.dbdbdeep.domain.schema.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 스냅샷이 없거나 스냅샷에 해당 테이블이 없음 */
public class SchemaNotFoundException extends BusinessException {

    private SchemaNotFoundException(String code, String message) {
        super(HttpStatus.NOT_FOUND, code, message);
    }

    /** 404 SCHEMA_NOT_FOUND */
    public static SchemaNotFoundException snapshot() {
        return new SchemaNotFoundException("SCHEMA_NOT_FOUND", "수집한 스키마가 없습니다. 먼저 스키마 수집을 실행하세요.");
    }

    /** 404 TABLE_NOT_FOUND */
    public static SchemaNotFoundException table(String name) {
        return new SchemaNotFoundException("TABLE_NOT_FOUND", "최신 스냅샷에 테이블 " + name + "이(가) 없습니다.");
    }
}
