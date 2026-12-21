package com.dbdbdeep.domain.connection.service;

import com.dbdbdeep.domain.connection.config.ConnectionProperties;
import com.dbdbdeep.domain.connection.crypto.SecretCipher;
import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.entity.DbEnvironment;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.exception.MasterKeyMissingException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.targetdb.config.TargetDbConfig;
import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import javax.sql.DataSource;
import org.springframework.beans.factory.annotation.Qualifier;
import com.zaxxer.hikari.HikariDataSource;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/**
 * 등록된 연결별 커넥션 풀. 처음 쓸 때 만들고, 연결이 수정·삭제되면 닫는다.
 * 분석 쿼리는 statement_timeout으로 끊으므로 소켓 타임아웃은 두지 않는다. 잠금은 lock_timeout(connection.lock-timeout)만큼만 기다린다.
 */
@Slf4j
@Component
public class TargetDataSourceRegistry {

    private final DbConnectionRepository repository;
    private final SecretCipher cipher;
    private final ConnectionProperties properties;
    private final DataSource defaultDataSource;
    private final TargetDbProperties.Environment defaultEnvironment;
    private final Map<UUID, HikariDataSource> pools = new ConcurrentHashMap<>();

    /** 의존성 주입 */
    public TargetDataSourceRegistry(DbConnectionRepository repository, SecretCipher cipher,
                                    ConnectionProperties properties,
                                    @Qualifier(TargetDbConfig.DATA_SOURCE) DataSource defaultDataSource,
                                    TargetDbProperties targetDbProperties) {
        this.defaultDataSource = defaultDataSource;
        this.defaultEnvironment = targetDbProperties.environment();
        this.repository = repository;
        this.cipher = cipher;
        this.properties = properties;
    }

    /** 분석·스키마 수집에 쓸 DataSource. null이면 설정 파일의 기본 대상 DB */
    public DataSource resolve(UUID connectionId) {
        return connectionId == null ? defaultDataSource : get(connectionId);
    }

    /**
     * 이 대상에서 실측(EXPLAIN ANALYZE)을 해도 되는지. null이면 설정 파일 대상 DB의 환경,
     * 등록된 연결이면 연결의 환경. 연결을 찾지 못하면 안전하게 false.
     */
    public boolean measureAllowed(UUID connectionId) {
        if (connectionId == null) {
            return defaultEnvironment != TargetDbProperties.Environment.PRODUCTION;
        }
        return repository.findById(connectionId).map(c -> c.getEnvironment().measureAllowed()).orElse(false);
    }

    /**
     * 실측(EXPLAIN ANALYZE)을 할 연결(#203). 이 연결이 실측 허용이면 그대로 쓰고, 운영이면 같은 서비스(#183)의
     * 접속 OK인 스테이징 연결에서 잰다. 어느 쪽도 없으면 null(실측 건너뜀).
     */
    public MeasureTarget measureTarget(UUID connectionId) {
        if (measureAllowed(connectionId)) {
            return new MeasureTarget(connectionId, null);
        }
        if (connectionId == null) {
            return null;
        }
        return repository.findById(connectionId)
                .flatMap(c -> repository.findByServiceIdAndEnvironment(c.getServiceId(), DbEnvironment.STAGING))
                .filter(s -> !s.getId().equals(connectionId) && s.getStatus() == ConnectionStatus.OK)
                .map(s -> new MeasureTarget(s.getId(), s.getName()))
                .orElse(null);
    }

    /** 실측할 연결. stagingName이 있으면 운영 연결 대신 같은 서비스의 스테이징에서 잰다 */
    public record MeasureTarget(UUID connectionId, String stagingName) {

        public boolean substituted() {
            return stagingName != null;
        }

        /** 단계 메시지 앞에 붙일 말 */
        public String prefix() {
            return substituted() ? "스테이징(" + stagingName + ")에서 실측: " : "";
        }
    }

    /** 연결 id의 풀. 없으면 만든다. 마스터 키가 없으면 503, 없는 연결이면 404 */
    public HikariDataSource get(UUID id) {
        return pools.computeIfAbsent(id, this::create);
    }

    /** 풀을 닫고 뺀다(수정·삭제 시) */
    public void evict(UUID id) {
        HikariDataSource ds = pools.remove(id);
        if (ds != null) {
            ds.close();
            log.info("연결 풀 닫음 connectionId={}", id);
        }
    }

    /** 열려 있는 풀 수(테스트·모니터링용) */
    public int size() {
        return pools.size();
    }

    @PreDestroy
    void closeAll() {
        pools.keySet().forEach(this::evict);
    }

    private HikariDataSource create(UUID id) {
        if (!cipher.available()) {
            throw new MasterKeyMissingException();
        }
        DbConnection c = repository.findById(id).orElseThrow(ConnectionNotFoundException::new);
        ConnectionTarget target = new ConnectionTarget(c.getHost(), c.getPort(), c.getDatabaseName(),
                c.getUsername(), cipher.decrypt(c.passwordCipher()), c.getSslMode());
        Duration connectTimeout = properties.connectTimeout();
        HikariDataSource ds = new HikariDataSource();
        ds.setPoolName("target-" + id.toString().substring(0, 8));
        ds.setDataSource(target.dataSource(connectTimeout, Duration.ZERO, properties.lockTimeout()));
        ds.setMaximumPoolSize(properties.poolSize());
        ds.setMinimumIdle(0);
        ds.setReadOnly(true);
        ds.setConnectionTimeout(Math.max(250, connectTimeout.toMillis()));
        ds.setInitializationFailTimeout(-1);
        log.info("연결 풀 생성 connectionId={} {}", id, target);
        return ds;
    }
}
