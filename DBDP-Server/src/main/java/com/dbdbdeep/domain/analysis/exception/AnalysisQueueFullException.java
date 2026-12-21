package com.dbdbdeep.domain.analysis.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 분석 스레드와 대기열이 모두 차 있음 */
public class AnalysisQueueFullException extends BusinessException {

    /** 429 */
    public AnalysisQueueFullException() {
        super(HttpStatus.TOO_MANY_REQUESTS, "TOO_MANY_ANALYSES", "분석 요청이 많습니다. 잠시 후 다시 시도하세요.");
    }
}
