package com.dbdbdeep.domain.erdmap.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 실측한 분석이 없어 맵을 만들 수 없다 */
public class ErdMapNotFoundException extends BusinessException {

    public ErdMapNotFoundException() {
        super(HttpStatus.NOT_FOUND, "ERD_MAP_NOT_FOUND", "실측한 쿼리가 없어 ERD 병목 맵을 만들 수 없습니다.");
    }
}
