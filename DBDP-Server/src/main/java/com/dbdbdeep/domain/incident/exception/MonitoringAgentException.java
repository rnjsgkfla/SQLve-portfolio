package com.dbdbdeep.domain.incident.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** Monitoring Agent 호출 실패. 같은 대상 진단 중(409 target_busy)이면 code=INCIDENT_TARGET_BUSY */
public class MonitoringAgentException extends BusinessException {

    public MonitoringAgentException(HttpStatus status, String code, String message) {
        super(status, code, message);
    }

    public static MonitoringAgentException unavailable(String message) {
        return new MonitoringAgentException(HttpStatus.SERVICE_UNAVAILABLE, "MONITORING_AGENT_UNAVAILABLE", message);
    }

    public static MonitoringAgentException busy() {
        return new MonitoringAgentException(HttpStatus.CONFLICT, "INCIDENT_TARGET_BUSY",
                "같은 대상 DB에 진행 중인 운영 진단이 있습니다. 끝난 뒤 다시 요청하세요.");
    }
}
