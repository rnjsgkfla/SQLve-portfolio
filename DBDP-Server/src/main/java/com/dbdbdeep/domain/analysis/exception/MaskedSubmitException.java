package com.dbdbdeep.domain.analysis.exception;

import com.dbdbdeep.domain.targetdb.dto.SqlErrorDetail;
import com.dbdbdeep.global.exception.BusinessException;
import com.dbdbdeep.global.sql.SqlMasker;

/**
 * sqlRef로 접수하다 난 오류(안전 검사·EXPLAIN 실패 등). 코드와 상태는 그대로 두고 메시지·힌트의 인용 값을 가린다(#69).
 * 원문을 모르는 화면에 PostgreSQL 오류 문구로 값이 새지 않게 한다.
 */
public class MaskedSubmitException extends BusinessException {

    private final transient Object detail;

    public MaskedSubmitException(BusinessException original) {
        super(original.getStatus(), original.getCode(), SqlMasker.message(original.getMessage()));
        Object d = original.getDetail();
        this.detail = d instanceof SqlErrorDetail e
                // 위치는 원문 기준이라 가린 문장과 맞지 않아 뺀다
                ? new SqlErrorDetail(e.sqlState(), null, null, null, SqlMasker.message(e.hint()))
                : d;
        initCause(original);
    }

    @Override
    public Object getDetail() {
        return detail;
    }
}
