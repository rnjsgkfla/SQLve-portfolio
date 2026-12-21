package com.dbdbdeep.domain.report.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 보고서를 만들 수 없는 분석(에이전트 작업이 없거나 끝나지 않음, Builder 미설정) */
public class ReportNotAvailableException extends BusinessException {

    public ReportNotAvailableException(String message) {
        super(HttpStatus.CONFLICT, "REPORT_NOT_AVAILABLE", message);
    }
}
