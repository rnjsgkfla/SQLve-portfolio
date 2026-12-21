package com.dbdbdeep.domain.dbservice.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 서비스 등록 때 스테이징·운영 중 하나라도 접속 테스트에 실패하면 저장하지 않는다(#183) */
public class ServiceConnectionTestFailedException extends BusinessException {

    public ServiceConnectionTestFailedException(String role, String reason) {
        super(HttpStatus.UNPROCESSABLE_ENTITY, "SERVICE_CONNECTION_TEST_FAILED",
                role + " 연결 테스트에 실패해 저장하지 않았습니다: " + reason);
    }
}
