package com.dbdbdeep.domain.dashboard.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 이 연결에서는 지표를 수집할 수 없다(pg_stat_statements가 없음). 화면은 '수집한 지표가 아직 없습니다'로 보여 준다 */
public class DashboardMetricsNotFoundException extends BusinessException {

    public DashboardMetricsNotFoundException() {
        super(HttpStatus.NOT_FOUND, "DASHBOARD_METRICS_NOT_FOUND", "이 DB에서 수집한 지표가 없습니다. pg_stat_statements 확장이 필요합니다.");
    }
}
