package com.dbdbdeep.domain.dbservice.exception;

import com.dbdbdeep.global.exception.BusinessException;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;

/**
 * 같은 운영 DB가 이미 다른 서비스의 운영 연결로 등록돼 있음(#212).
 * 모니터링 데이터는 연결 단위로 쌓이므로 같은 DB는 서비스 하나로 모은다. detail에 기존 서비스 id·이름
 */
public class DatabaseAlreadyRegisteredException extends BusinessException {

    private final UUID serviceId;
    private final String serviceName;

    public DatabaseAlreadyRegisteredException(UUID serviceId, String serviceName) {
        super(HttpStatus.CONFLICT, "DATABASE_ALREADY_REGISTERED",
                "이 운영 DB는 이미 '" + serviceName + "' 서비스로 등록돼 있습니다. 기존 서비스를 쓰세요(내 목록에서 뺐으면 되돌리기).");
        this.serviceId = serviceId;
        this.serviceName = serviceName;
    }

    @Override
    public Object getDetail() {
        return Map.of("serviceId", serviceId, "serviceName", serviceName);
    }
}
