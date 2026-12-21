package com.dbdbdeep.domain.targetdb.exception;

import com.dbdbdeep.domain.targetdb.dto.SqlErrorDetail;
import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 사용자 SQL 자체의 오류(문법 오류, 없는 테이블 등). DB의 오류 문장과 위치·제안을 전달한다. */
public class TargetSqlException extends BusinessException {

    private final SqlErrorDetail detail;

    /** 오류 문장과 위치·제안으로 생성 */
    public TargetSqlException(String message, SqlErrorDetail detail) {
        super(HttpStatus.BAD_REQUEST, "SQL_EXECUTION_FAILED", message);
        this.detail = detail;
    }

    /** DB가 준 SQLState */
    public String getSqlState() {
        return detail.sqlState();
    }

    /** 오류 위치·제안 (응답의 detail 필드) */
    @Override
    public SqlErrorDetail getDetail() {
        return detail;
    }
}
