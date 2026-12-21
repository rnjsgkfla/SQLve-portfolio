package com.dbdbdeep.domain.analysis.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 없는 분석 ID */
public class AnalysisNotFoundException extends BusinessException {

    /** 분석 ID는 메시지에 넣지 않는다(요청 경로에 이미 있음) */
    public AnalysisNotFoundException() {
        super(HttpStatus.NOT_FOUND, "ANALYSIS_NOT_FOUND", "분석을 찾을 수 없습니다.");
    }
}
