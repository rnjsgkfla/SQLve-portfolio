package com.dbdbdeep.domain.dashboard.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** queryid의 문장을 찾지 못했다(수집 기록에도 없고 pg_stat_statements에서도 밀려남) */
public class QueryStatementNotFoundException extends BusinessException {

    public QueryStatementNotFoundException() {
        super(HttpStatus.NOT_FOUND, "QUERY_STATEMENT_NOT_FOUND", "이 쿼리의 전체 문장을 찾을 수 없습니다.");
    }
}
