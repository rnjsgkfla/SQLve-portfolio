package com.dbdbdeep.domain.connection.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 마스터 키가 설정되지 않아 접속 정보를 암호화·복호화할 수 없음 */
public class MasterKeyMissingException extends BusinessException {

    /** 503 */
    public MasterKeyMissingException() {
        super(HttpStatus.SERVICE_UNAVAILABLE, "MASTER_KEY_MISSING",
                "서버에 마스터 키(DBDP_MASTER_KEY)가 설정되지 않아 DB 연결 기능을 사용할 수 없습니다.");
    }
}
