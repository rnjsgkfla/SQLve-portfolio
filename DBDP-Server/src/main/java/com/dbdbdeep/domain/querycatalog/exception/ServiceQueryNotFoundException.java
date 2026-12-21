package com.dbdbdeep.domain.querycatalog.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

public class ServiceQueryNotFoundException extends BusinessException {

    public ServiceQueryNotFoundException() {
        super(HttpStatus.NOT_FOUND, "SERVICE_QUERY_NOT_FOUND", "서비스 쿼리를 찾을 수 없습니다.");
    }
}
