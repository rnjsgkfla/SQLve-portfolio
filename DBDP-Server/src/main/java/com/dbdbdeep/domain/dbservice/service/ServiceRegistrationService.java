package com.dbdbdeep.domain.dbservice.service;

import com.dbdbdeep.domain.connection.crypto.SecretCipher;
import com.dbdbdeep.domain.connection.dto.ConnectionTestResponse;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.entity.DbEnvironment;
import com.dbdbdeep.domain.connection.exception.MasterKeyMissingException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.connection.service.ConnectionTarget;
import com.dbdbdeep.domain.connection.service.ConnectionTester;
import com.dbdbdeep.domain.dbservice.dto.ServiceConnectionInput;
import com.dbdbdeep.domain.dbservice.dto.ServiceCreateRequest;
import com.dbdbdeep.domain.dbservice.entity.DbService;
import com.dbdbdeep.domain.dbservice.exception.DuplicateServiceNameException;
import com.dbdbdeep.domain.dbservice.exception.ServiceConnectionTestFailedException;
import com.dbdbdeep.domain.dbservice.repository.DbServiceRepository;
import java.time.Instant;
import java.util.UUID;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 서비스 등록(#183). 스테이징·운영 연결을 먼저 둘 다 접속 테스트하고, 둘 다 성공해야 서비스와 두 연결을 한 트랜잭션으로 저장한다.
 * 접속 테스트는 오래 걸릴 수 있어 트랜잭션 밖에서 한다.
 */
@Service
public class ServiceRegistrationService {

    static final String STAGING_SUFFIX = " (스테이징)";
    static final String PRODUCTION_SUFFIX = " (운영)";

    private final DbServiceRepository services;
    private final DbConnectionRepository connections;
    private final ConnectionTester tester;
    private final SecretCipher cipher;
    private final TransactionTemplate tx;
    private final DuplicateDatabaseGuard duplicates;
    private final org.springframework.context.ApplicationEventPublisher events;

    public ServiceRegistrationService(DbServiceRepository services, DbConnectionRepository connections,
                                      ConnectionTester tester, SecretCipher cipher,
                                      PlatformTransactionManager transactionManager,
                                      org.springframework.context.ApplicationEventPublisher events,
                                      DuplicateDatabaseGuard duplicates) {
        this.events = events;
        this.duplicates = duplicates;
        this.services = services;
        this.connections = connections;
        this.tester = tester;
        this.cipher = cipher;
        this.tx = new TransactionTemplate(transactionManager);
    }

    /** @return 새 서비스 id */
    public UUID register(ServiceCreateRequest request) {
        if (!cipher.available()) {
            throw new MasterKeyMissingException();
        }
        String name = request.name().trim();
        requireFreeName(name);
        // 같은 운영 DB가 이미 다른 서비스면 409(#212). 접속 테스트 전에 막는다
        duplicates.requireNewProduction(request.production().host(), request.production().portOrDefault(),
                request.production().database(), null);

        ConnectionTestResponse staging = test("스테이징", request.staging());
        ConnectionTestResponse production = test("운영", request.production());

        Instant now = Instant.now();
        String description = blankToNull(request.description());
        try {
            return tx.execute(s -> {
                DbService service = services.save(DbService.create(name, description));
                DbConnection stagingSaved = connections.save(connection(service.getId(), name + STAGING_SUFFIX,
                        request.staging(), DbEnvironment.STAGING, description, staging, now));
                DbConnection productionSaved = connections.save(connection(service.getId(), name + PRODUCTION_SUFFIX,
                        request.production(), DbEnvironment.PRODUCTION, description, production, now));
                connections.flush();
                // 커밋 뒤 두 연결의 스키마 자동 수집(#200)
                events.publishEvent(new com.dbdbdeep.domain.connection.event.ConnectionSavedEvent(
                        java.util.List.of(stagingSaved.getId(), productionSaved.getId())));
                return service.getId();
            });
        } catch (DataIntegrityViolationException e) {
            // 동시 등록으로 이름 유니크 제약에 걸림
            throw new DuplicateServiceNameException(name);
        }
    }

    private void requireFreeName(String name) {
        if (services.existsByName(name) || connections.existsByName(name + STAGING_SUFFIX)
                || connections.existsByName(name + PRODUCTION_SUFFIX)) {
            throw new DuplicateServiceNameException(name);
        }
    }

    private ConnectionTestResponse test(String role, ServiceConnectionInput in) {
        ConnectionTestResponse result = tester.test(target(in));
        if (!result.success()) {
            throw new ServiceConnectionTestFailedException(role, result.message());
        }
        return result;
    }

    private DbConnection connection(UUID serviceId, String name, ServiceConnectionInput in, DbEnvironment role,
                                    String description, ConnectionTestResponse tested, Instant now) {
        DbConnection c = DbConnection.create(name, in.host().trim(), in.portOrDefault(), in.database().trim(),
                in.username().trim(), cipher.encrypt(in.password()), in.sslModeOrDefault(), role, description,
                in.dbKeyOrNull()).inService(serviceId);
        c.recordTest(true, tested.serverVersion(), now);
        return c;
    }

    private static ConnectionTarget target(ServiceConnectionInput in) {
        return new ConnectionTarget(in.host().trim(), in.portOrDefault(), in.database().trim(), in.username().trim(),
                in.password(), in.sslModeOrDefault());
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}
