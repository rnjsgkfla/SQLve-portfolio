package com.dbdbdeep.domain.report.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 보고서 화면(#91) 상태·권한 오류. 메시지는 화면에 그대로 보여 준다 */
public class ReportReviewException extends BusinessException {

    private ReportReviewException(HttpStatus status, String code, String message) {
        super(status, code, message);
    }

    public static ReportReviewException notReady() {
        return new ReportReviewException(HttpStatus.CONFLICT, "REPORT_NOT_READY",
                "보고서를 아직 만들지 못했습니다. 잠시 후 다시 시도하거나 보고서를 다시 만들어 주세요.");
    }

    public static ReportReviewException alreadyRequested() {
        return new ReportReviewException(HttpStatus.CONFLICT, "REPORT_ALREADY_REQUESTED", "이미 DBA에게 요청한 보고서입니다.");
    }

    public static ReportReviewException notVerified() {
        return new ReportReviewException(HttpStatus.CONFLICT, "REPORT_NOT_VERIFIED", "검증을 통과한 후보만 승인할 수 있습니다.");
    }

    public static ReportReviewException notWaiting() {
        return new ReportReviewException(HttpStatus.CONFLICT, "REPORT_NOT_WAITING", "결정을 기다리는 보고서가 아닙니다.");
    }

    public static ReportReviewException alreadyDecided() {
        return new ReportReviewException(HttpStatus.CONFLICT, "REPORT_ALREADY_DECIDED",
                "DBA가 이미 결정한 보고서는 다시 만들 수 없습니다. 다시 진단하려면 새로 분석하거나 장애를 접수해 주세요.");
    }

    public static ReportReviewException stale() {
        return new ReportReviewException(HttpStatus.CONFLICT, "REPORT_STALE",
                "보고 있던 화면 이후에 보고서가 바뀌었습니다. 새로고침한 뒤 다시 결정해 주세요.");
    }

    public static ReportReviewException invalid(String message) {
        return new ReportReviewException(HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", message);
    }

    public static ReportReviewException forbidden(String message) {
        return new ReportReviewException(HttpStatus.FORBIDDEN, "FORBIDDEN", message);
    }
}
