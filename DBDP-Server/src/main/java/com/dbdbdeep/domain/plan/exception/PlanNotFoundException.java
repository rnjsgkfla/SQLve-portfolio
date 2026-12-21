package com.dbdbdeep.domain.plan.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 해당 종류의 실행계획이 없음(실측을 건너뛰었거나 아직 진행 중) */
public class PlanNotFoundException extends BusinessException {

    /** 404 */
    public PlanNotFoundException() {
        super(HttpStatus.NOT_FOUND, "PLAN_NOT_FOUND", "실행계획이 없습니다. 실측을 건너뛰었거나 아직 진행 중입니다.");
    }
}
