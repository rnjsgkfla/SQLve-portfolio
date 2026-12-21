package com.dbdbdeep.domain.dbservice.service;

import com.dbdbdeep.domain.dbservice.exception.ServiceNotFoundException;
import com.dbdbdeep.domain.dbservice.repository.DbServiceRepository;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * 내 목록에서 빼기·되돌리기(#206). 서비스는 모든 직원이 함께 쓰므로 지우지 않고, 그 직원의 목록에서만 숨긴다.
 * 연결·스키마·수집 이력·분석 이력은 그대로 남고 다른 직원에게는 계속 보인다
 */
@Service
public class ServiceMembershipService {

    private final JdbcTemplate appDb;
    private final DbServiceRepository services;

    public ServiceMembershipService(JdbcTemplate appDb, DbServiceRepository services) {
        this.appDb = appDb;
        this.services = services;
    }

    /** 내 목록에서 빼기. 이미 뺐으면 그대로 */
    public void hide(UUID serviceId, String employeeNo) {
        requireService(serviceId);
        appDb.update("insert into service_hidden (employee_no, service_id) values (?, ?) on conflict do nothing",
                employeeNo, serviceId);
    }

    /** 내 목록에 되돌리기. 빼지 않았으면 그대로 */
    public void restore(UUID serviceId, String employeeNo) {
        requireService(serviceId);
        appDb.update("delete from service_hidden where employee_no = ? and service_id = ?", employeeNo, serviceId);
    }

    /** 이 직원이 목록에서 뺀 서비스 id */
    public Set<UUID> hidden(String employeeNo) {
        if (employeeNo == null) {
            return Set.of();
        }
        return new HashSet<>(appDb.queryForList("select service_id from service_hidden where employee_no = ?",
                UUID.class, employeeNo));
    }

    private void requireService(UUID serviceId) {
        if (!services.existsById(serviceId)) {
            throw new ServiceNotFoundException();
        }
    }
}
