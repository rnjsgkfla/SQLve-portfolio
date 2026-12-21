package com.dbdbdeep.domain.dbservice.service;

import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.dbservice.exception.DatabaseAlreadyRegisteredException;
import com.dbdbdeep.domain.dbservice.repository.DbServiceRepository;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * 같은 운영 DB 중복 등록 막기(#212). 모니터링 데이터(부하·쿼리 표본, 이력, 세션 스냅샷)는 연결 단위로 쌓이므로,
 * 같은 운영 DB를 다른 서비스로 또 등록하면 기록이 0부터 시작하고 수집이 중복된다.
 * 스테이징 DB는 여러 서비스가 함께 쓸 수 있어 막지 않는다.
 */
@Component
public class DuplicateDatabaseGuard {

    private final DbConnectionRepository connections;
    private final DbServiceRepository services;

    public DuplicateDatabaseGuard(DbConnectionRepository connections, DbServiceRepository services) {
        this.connections = connections;
        this.services = services;
    }

    /**
     * 같은 DB를 가리키는 운영 연결이 다른 서비스에 있으면 409.
     * @param ownServiceId 수정하는 연결의 서비스(자기 서비스는 제외). 새로 등록하면 null
     */
    public void requireNewProduction(String host, int port, String database, UUID ownServiceId) {
        connections.findProductionTo(host.trim(), port, database.trim()).stream()
                .map(DbConnection::getServiceId)
                .filter(id -> !id.equals(ownServiceId))
                .findFirst()
                .ifPresent(id -> {
                    String name = services.findById(id).map(s -> s.getName()).orElse("알 수 없음");
                    throw new DatabaseAlreadyRegisteredException(id, name);
                });
    }
}
