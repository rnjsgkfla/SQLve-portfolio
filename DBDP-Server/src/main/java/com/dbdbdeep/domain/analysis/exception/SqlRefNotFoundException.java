package com.dbdbdeep.domain.analysis.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** sqlRef가 없거나 만료됐거나 다른 연결의 것 */
public class SqlRefNotFoundException extends BusinessException {

    public SqlRefNotFoundException() {
        super(HttpStatus.NOT_FOUND, "SQL_REF_NOT_FOUND",
                "분석할 쿼리를 찾을 수 없습니다. 쿼리 참조가 만료됐을 수 있으니 화면을 새로 고쳐 다시 가져오세요.");
    }
}
