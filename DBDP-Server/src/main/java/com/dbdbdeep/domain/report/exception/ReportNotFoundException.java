package com.dbdbdeep.domain.report.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 보고서가 없다 */
public class ReportNotFoundException extends BusinessException {

    public ReportNotFoundException() {
        super(HttpStatus.NOT_FOUND, "REPORT_NOT_FOUND", "보고서를 찾을 수 없습니다.");
    }
}
