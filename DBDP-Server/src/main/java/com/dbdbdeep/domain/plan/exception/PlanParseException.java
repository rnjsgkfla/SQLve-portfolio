package com.dbdbdeep.domain.plan.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** EXPLAIN JSON 구조가 예상과 다름. 사용자 SQL이 아니라 서버 쪽 문제라 500 */
public class PlanParseException extends BusinessException {

    /** 원인 설명으로 생성 */
    public PlanParseException(String reason, Throwable cause) {
        super(HttpStatus.INTERNAL_SERVER_ERROR, "PLAN_PARSE_FAILED", "실행계획을 해석하지 못했습니다: " + reason);
        if (cause != null) {
            initCause(cause);
        }
    }
}
