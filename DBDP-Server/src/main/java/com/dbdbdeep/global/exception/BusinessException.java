package com.dbdbdeep.global.exception;

import org.springframework.http.HttpStatus;

/**
 * 사용자에게 코드와 메시지를 그대로 전달하는 업무 예외.
 * 오류별 추가 정보가 있으면 {@link #getDetail()}을 재정의한다(응답의 detail 필드).
 */
public class BusinessException extends RuntimeException {

    private final HttpStatus status;
    private final String code;

    public BusinessException(HttpStatus status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public HttpStatus getStatus() {
        return status;
    }

    public String getCode() {
        return code;
    }

    /** 응답에 함께 내려줄 추가 정보. 기본은 없음 */
    public Object getDetail() {
        return null;
    }
}
