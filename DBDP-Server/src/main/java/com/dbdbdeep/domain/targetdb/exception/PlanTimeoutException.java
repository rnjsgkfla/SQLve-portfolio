package com.dbdbdeep.domain.targetdb.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/**
 * 대상 DB 쿼리가 statement_timeout을 넘어 취소됨(SQLState 57014).
 * 파이프라인(A8)은 이 예외로 실측 단계만 SKIPPED 처리하고 분석을 계속한다.
 */
public class PlanTimeoutException extends BusinessException {

    /** 적용했던 시간 상한(예: 5min)으로 메시지 생성 */
    public PlanTimeoutException(String timeout) {
        this("PLAN_TIMEOUT", timeout + " 안에 실행이 끝나지 않았습니다.");
    }

    /** 하위 종류(잠금 대기)용 */
    protected PlanTimeoutException(String code, String message) {
        super(HttpStatus.UNPROCESSABLE_CONTENT, code, message);
    }
}
