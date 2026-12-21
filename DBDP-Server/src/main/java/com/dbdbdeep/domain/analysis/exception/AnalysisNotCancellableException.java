package com.dbdbdeep.domain.analysis.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 이미 끝난(DONE·FAILED·CANCELLED) 분석은 취소할 수 없다 */
public class AnalysisNotCancellableException extends BusinessException {

    public AnalysisNotCancellableException() {
        super(HttpStatus.CONFLICT, "ANALYSIS_NOT_CANCELLABLE", "이미 끝난 분석은 취소할 수 없습니다.");
    }
}
