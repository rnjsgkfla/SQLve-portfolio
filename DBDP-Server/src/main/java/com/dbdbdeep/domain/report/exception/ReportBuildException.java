package com.dbdbdeep.domain.report.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** Builder가 거절(422)했거나 응답하지 않아 보고서를 만들지 못했다 */
public class ReportBuildException extends BusinessException {

    public ReportBuildException(String message) {
        super(HttpStatus.BAD_GATEWAY, "REPORT_BUILD_FAILED", message);
    }
}
