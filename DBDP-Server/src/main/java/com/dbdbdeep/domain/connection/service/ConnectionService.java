package com.dbdbdeep.domain.connection.service;

import com.dbdbdeep.domain.analysis.exception.InvalidParameterException;
import com.dbdbdeep.domain.connection.crypto.SecretCipher;
import com.dbdbdeep.domain.connection.dto.ConnectionRequest;
import com.dbdbdeep.domain.connection.dto.ConnectionResponse;
import com.dbdbdeep.domain.connection.dto.ConnectionTestResponse;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.event.ConnectionSavedEvent;
import com.dbdbdeep.domain.analysis.entity.AnalysisStatus;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.connection.exception.ConnectionInUseException;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.exception.DuplicateConnectionNameException;
import com.dbdbdeep.domain.connection.exception.MasterKeyMissingException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.incident.repository.IncidentRepository;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** DB 연결 등록·조회·수정·삭제. 비밀번호는 암호화해서만 저장한다 */
@Service
@Transactional
public class ConnectionService {

    private final DbConnectionRepository repository;
    private final SecretCipher cipher;
    private final ConnectionTester tester;
    private final TargetDataSourceRegistry registry;
    private final com.dbdbdeep.domain.dbservice.repository.DbServiceRepository services;
    private final AnalysisRequestRepository analyses;
    private final IncidentRepository incidents;
    private final ApplicationEventPublisher events;
    private final com.dbdbdeep.domain.dbservice.service.DuplicateDatabaseGuard duplicates;

    /** 의존성 주입 */
    public ConnectionService(DbConnectionRepository repository, SecretCipher cipher, ConnectionTester tester,
                             TargetDataSourceRegistry registry,
                             com.dbdbdeep.domain.dbservice.repository.DbServiceRepository services,
                             AnalysisRequestRepository analyses, IncidentRepository incidents,
                             ApplicationEventPublisher events,
                             com.dbdbdeep.domain.dbservice.service.DuplicateDatabaseGuard duplicates) {
        this.events = events;
        this.duplicates = duplicates;
        this.services = services;
        this.analyses = analyses;
        this.incidents = incidents;
        this.repository = repository;
        this.cipher = cipher;
        this.tester = tester;
        this.registry = registry;
    }

    /** 저장 전 접속 테스트. 저장하지 않으므로 마스터 키가 없어도 된다 */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public ConnectionTestResponse testUnsaved(ConnectionRequest request) {
        if (!request.hasPassword()) {
            throw new InvalidParameterException("password를 입력하세요.");
        }
        return tester.test(new ConnectionTarget(request.host().trim(), request.portOrDefault(),
                request.database().trim(), request.username().trim(), request.password(), request.sslModeOrDefault()));
    }

    /** 저장된 연결 테스트. 결과(status, serverVersion, lastTestedAt)를 기록한다 */
    public ConnectionTestResponse testSaved(UUID id) {
        requireKey();
        DbConnection c = find(id);
        ConnectionTestResponse result = tester.test(new ConnectionTarget(c.getHost(), c.getPort(),
                c.getDatabaseName(), c.getUsername(), cipher.decrypt(c.passwordCipher()), c.getSslMode()));
        c.recordTest(result.success(), result.serverVersion(), Instant.now());
        return result;
    }

    /** 등록. 비밀번호 필수 */
    public ConnectionResponse create(ConnectionRequest request) {
        requireKey();
        if (!request.hasPassword()) {
            throw new InvalidParameterException("password를 입력하세요.");
        }
        String name = request.name().trim();
        if (repository.existsByName(name) || services.existsByName(name)) {
            throw new DuplicateConnectionNameException(name);
        }
        if (request.environmentOrDefault() == com.dbdbdeep.domain.connection.entity.DbEnvironment.PRODUCTION) {
            // 같은 운영 DB가 이미 다른 서비스면 409(#212)
            duplicates.requireNewProduction(request.host(), request.portOrDefault(), request.database(), null);
        }
        DbConnection connection = DbConnection.create(name, request.host().trim(), request.portOrDefault(),
                request.database().trim(), request.username().trim(), cipher.encrypt(request.password()),
                request.sslModeOrDefault(), request.environmentOrDefault(), blankToNull(request.description()),
                request.dbKeyOrNull());
        // 한 건 등록은 연결 하나짜리 서비스를 같이 만든다(#183). 한 쌍 등록은 POST /api/services
        services.saveAndFlush(com.dbdbdeep.domain.dbservice.entity.DbService.create(connection.getServiceId(), name,
                blankToNull(request.description())));
        DbConnection saved = save(connection, name);
        // 커밋 뒤 스키마 자동 수집(#200)
        events.publishEvent(new ConnectionSavedEvent(List.of(saved.getId())));
        return ConnectionResponse.from(saved);
    }

    /** 목록(이름 순) */
    @Transactional(readOnly = true)
    public List<ConnectionResponse> list() {
        return repository.findAllByOrderByNameAsc().stream().map(ConnectionResponse::from).toList();
    }

    /** 1개 */
    @Transactional(readOnly = true)
    public ConnectionResponse get(UUID id) {
        return ConnectionResponse.from(find(id));
    }

    /** 수정. 비밀번호를 비우면 기존 값 유지 */
    public ConnectionResponse update(UUID id, ConnectionRequest request) {
        requireKey();
        DbConnection connection = find(id);
        String name = request.name().trim();
        if (repository.existsByNameAndIdNot(name, id)) {
            throw new DuplicateConnectionNameException(name);
        }
        if (request.environmentOrDefault() == com.dbdbdeep.domain.connection.entity.DbEnvironment.PRODUCTION) {
            // 수정으로 다른 서비스의 운영 DB와 같아지는 것도 막는다(#212)
            duplicates.requireNewProduction(request.host(), request.portOrDefault(), request.database(),
                    connection.getServiceId());
        }
        connection.update(name, request.host().trim(), request.portOrDefault(), request.database().trim(),
                request.username().trim(), request.hasPassword() ? cipher.encrypt(request.password()) : null,
                request.sslModeOrDefault(), request.environmentOrDefault(), blankToNull(request.description()),
                request.dbKeyOrNull());
        ConnectionResponse response = ConnectionResponse.from(save(connection, name));
        registry.evict(id);
        // 접속 대상이 바뀌었을 수 있어 커밋 뒤 다시 수집(#200). 구조가 같으면 새 버전을 만들지 않는다
        events.publishEvent(new ConnectionSavedEvent(List.of(id)));
        return response;
    }

    /**
     * 연결 하나 삭제. 연결이 하나뿐인 서비스(예전 방식 등록)는 서비스도 함께 지운다.
     * 스테이징·운영 한 쌍인 서비스의 연결이면 지우지 않고 그 서비스 id를 돌려준다(호출한 쪽이 한 쌍을 함께 목록에서 뺀다, #225).
     * 진행 중인 분석·해결되지 않은 장애가 있으면 409
     *
     * @return 한 쌍이라 지우지 않았으면 서비스 id, 지웠으면 null
     */
    public UUID delete(UUID id) {
        DbConnection c = find(id);
        if (repository.findAllByServiceId(c.getServiceId()).size() > 1) {
            return c.getServiceId();
        }
        requireIdle(List.of(id));
        repository.delete(c);
        repository.flush();
        // 연결이 남지 않은 서비스는 같이 지운다
        if (!repository.existsByServiceId(c.getServiceId())) {
            services.deleteById(c.getServiceId());
        }
        registry.evict(id);
        return null;
    }

    /** 진행 중인 분석이나 해결되지 않은 장애가 있으면 409. 지우면 분석이 대상 없이 돌거나 장애가 대상을 잃는다 */
    private void requireIdle(List<UUID> ids) {
        if (ids.isEmpty()) {
            return;
        }
        if (analyses.existsByConnectionIdInAndStatusIn(ids, List.of(AnalysisStatus.PENDING, AnalysisStatus.RUNNING))) {
            throw new ConnectionInUseException("진행 중인 분석이 있습니다.");
        }
        if (incidents.existsByConnectionIdInAndResolvedAtIsNull(ids)) {
            throw new ConnectionInUseException("해결되지 않은 장애가 있습니다.");
        }
    }

    /** 엔티티 조회(다른 서비스용) */
    @Transactional(readOnly = true)
    public DbConnection find(UUID id) {
        return repository.findById(id).orElseThrow(ConnectionNotFoundException::new);
    }

    /** 동시 등록으로 이름 유니크 제약에 걸리면 409로 바꾼다 */
    private DbConnection save(DbConnection connection, String name) {
        try {
            return repository.saveAndFlush(connection);
        } catch (DataIntegrityViolationException e) {
            throw new DuplicateConnectionNameException(name);
        }
    }

    private void requireKey() {
        if (!cipher.available()) {
            throw new MasterKeyMissingException();
        }
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}
