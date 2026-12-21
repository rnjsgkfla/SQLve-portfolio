package com.dbdbdeep.domain.dbservice.service;

import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.entity.DbEnvironment;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.dbservice.repository.DbServiceRepository;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * 작업별 연결 선택(#183). SQL 분석·재작성 실측은 서비스의 스테이징 연결, 모니터링(대시보드)은 운영 연결을 쓴다.
 * id가 서비스 id면 역할에 맞는 연결로 바꾸고, 연결 id면 그대로 쓴다(이전 화면 호환).
 * 한쪽만 있는 예전 서비스는 있는 쪽을 쓴다. 없는 id는 그대로 돌려 원래 자리에서 404가 나게 한다.
 */
@Component
public class ServiceConnectionResolver {

    private final DbServiceRepository services;
    private final DbConnectionRepository connections;

    public ServiceConnectionResolver(DbServiceRepository services, DbConnectionRepository connections) {
        this.services = services;
        this.connections = connections;
    }

    /** SQL 분석·재작성 실측·스키마·ERD용. null이면 기본 대상 DB(null) */
    public UUID forAnalysis(UUID id) {
        return pick(id, DbEnvironment.STAGING);
    }

    /** 대시보드 지표용 */
    public UUID forMonitoring(UUID id) {
        return pick(id, DbEnvironment.PRODUCTION);
    }

    /**
     * 연결 id면 그 연결이 묶인 서비스 id, 아니면 받은 id 그대로(#246).
     * 대시보드 참조는 운영 연결, 분석 참조는 스테이징 연결로 발급되고 화면은 서비스 id를 보내서, 셋을 같은 단위로 맞출 때 쓴다.
     */
    public UUID serviceOf(UUID id) {
        if (id == null) {
            return null;
        }
        return connections.findById(id).map(DbConnection::getServiceId).orElse(id);
    }

    /** 두 id(서비스 또는 연결)가 같은 서비스를 가리키는지. 둘 다 null이면 같다(기본 대상 DB) */
    public boolean sameService(UUID a, UUID b) {
        return Objects.equals(serviceOf(a), serviceOf(b));
    }

    private UUID pick(UUID id, DbEnvironment role) {
        if (id == null) {
            return null;
        }
        // 한 건 등록(이관 포함) 서비스는 연결 id와 서비스 id가 같다: 연결이 먼저다
        if (connections.existsById(id) || !services.existsById(id)) {
            return id;
        }
        List<DbConnection> members = connections.findAllByServiceId(id);
        return members.stream().filter(c -> c.role() == role).findFirst()
                .or(() -> members.stream().findFirst())
                .map(DbConnection::getId)
                .orElse(id);
    }
}
