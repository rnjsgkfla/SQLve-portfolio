package com.dbdbdeep.global.exception;

import com.dbdbdeep.global.dto.ErrorResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.beans.TypeMismatchException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/** 오류 응답은 항상 JSON. SSE 요청(Accept: text/event-stream)의 404도 406으로 바뀌지 않게 Content-Type을 고정한다 */
@RestControllerAdvice
public class GlobalExceptionHandler extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(BusinessException.class)
    public ResponseEntity<ErrorResponse> handleBusiness(BusinessException e) {
        return ResponseEntity.status(e.getStatus()).contentType(MediaType.APPLICATION_JSON).body(ErrorResponse.of(e.getCode(), e.getMessage(), e.getDetail()));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorResponse> handleUnexpected(Exception e) {
        log.error("처리하지 못한 오류", e);
        return ResponseEntity.internalServerError()
                .contentType(MediaType.APPLICATION_JSON)
                .body(ErrorResponse.of("INTERNAL_ERROR", "서버 오류가 발생했습니다."));
    }

    /** Spring MVC 표준 예외(400, 404, 405 등)도 공통 오류 형식으로 응답한다. */
    @Override
    protected ResponseEntity<Object> handleExceptionInternal(
            Exception e, Object body, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        return ResponseEntity.status(status)
                .headers(headers)
                .contentType(MediaType.APPLICATION_JSON)
                .body(ErrorResponse.of(codeOf(e, status), messageOf(e, status)));
    }

    private String codeOf(Exception e, HttpStatusCode status) {
        if (e instanceof MethodArgumentNotValidException) {
            return "VALIDATION_FAILED";
        }
        if (e instanceof TypeMismatchException || e instanceof MissingServletRequestParameterException) {
            return "INVALID_PARAMETER";
        }
        HttpStatus resolved = HttpStatus.resolve(status.value());
        return resolved != null ? resolved.name() : "HTTP_" + status.value();
    }

    private String messageOf(Exception e, HttpStatusCode status) {
        if (status.is5xxServerError()) {
            return "서버 오류가 발생했습니다.";
        }
        if (e instanceof MethodArgumentNotValidException invalid
                && invalid.getBindingResult().getFieldError() != null) {
            return invalid.getBindingResult().getFieldError().getDefaultMessage();
        }
        if (e instanceof TypeMismatchException mismatch) {
            return mismatch.getPropertyName() + " 값의 형식이 올바르지 않습니다.";
        }
        if (e instanceof MissingServletRequestParameterException missing) {
            return missing.getParameterName() + " 값을 입력하세요.";
        }
        return "요청을 처리할 수 없습니다.";
    }
}
