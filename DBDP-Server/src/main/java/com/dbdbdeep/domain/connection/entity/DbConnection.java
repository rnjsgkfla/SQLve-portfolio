package com.dbdbdeep.domain.connection.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

/** 사용자가 등록한 대상 DB 접속 정보. 비밀번호는 암호문만 들고 있다 */
@Entity
@Table(name = "db_connection")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class DbConnection {

    @Id
    private UUID id;

    @Column(nullable = false, length = 50)
    private String name;

    /** 묶인 서비스(#183). 한 서비스에 역할(environment)별로 연결 하나 */
    @Column(name = "service_id", nullable = false, updatable = false)
    private UUID serviceId;

    @Column(nullable = false)
    private String host;

    @Column(nullable = false)
    private int port;

    /** 같은 물리 DB를 가리키는 연결끼리 같은 값. 비면 이 연결만의 범위 */
    @Column(name = "db_key", length = 63)
    private String dbKey;

    @Column(name = "database_name", nullable = false, length = 63)
    private String databaseName;

    @Column(nullable = false, length = 63)
    private String username;

    /** SecretCipher 암호문. 평문 비밀번호는 저장하지 않는다 */
    @Getter(AccessLevel.NONE)
    @Column(name = "password_cipher", nullable = false)
    private String passwordCipher;

    @Enumerated(EnumType.STRING)
    @Column(name = "ssl_mode", nullable = false, length = 20)
    private SslMode sslMode;

    @Column(length = 200)
    private String description;

    /** 운영이면 실측하지 않는다 */
    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private DbEnvironment environment;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10)
    private ConnectionStatus status;

    @Column(name = "server_version", length = 100)
    private String serverVersion;

    @Column(name = "last_tested_at")
    private Instant lastTestedAt;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    /** 새 연결 */
    public static DbConnection create(String name, String host, int port, String databaseName, String username,
                                      String passwordCipher, SslMode sslMode, DbEnvironment environment,
                                      String description, String dbKey) {
        DbConnection c = new DbConnection();
        c.id = UUID.randomUUID();
        // 따로 묶지 않으면 연결 id와 같은 id의 서비스에 혼자 속한다(V33 이관 규칙과 같음)
        c.serviceId = c.id;
        c.status = ConnectionStatus.UNKNOWN;
        c.passwordCipher = passwordCipher;
        c.apply(name, host, port, databaseName, username, sslMode, environment, description);
        c.dbKey = dbKey;
        return c;
    }

    /**
     * 접속 정보 수정. passwordCipher가 null이면 기존 비밀번호 유지.
     * 접속에 영향을 주는 값이 바뀌면 이전 테스트 결과를 지운다.
     */
    public void update(String name, String host, int port, String databaseName, String username,
                       String passwordCipher, SslMode sslMode, DbEnvironment environment, String description,
                       String dbKey) {
        boolean target = !this.host.equals(host) || this.port != port || !this.databaseName.equals(databaseName)
                || !this.username.equals(username) || this.sslMode != sslMode || passwordCipher != null;
        apply(name, host, port, databaseName, username, sslMode, environment, description);
        this.dbKey = dbKey;
        if (passwordCipher != null) {
            this.passwordCipher = passwordCipher;
        }
        if (target) {
            this.status = ConnectionStatus.UNKNOWN;
            this.serverVersion = null;
            this.lastTestedAt = null;
        }
    }

    /** 서비스에 묶는다(저장 전에만) */
    public DbConnection inService(UUID serviceId) {
        this.serviceId = serviceId;
        return this;
    }

    /** 서비스 안의 역할. 지금은 환경 값과 같다 */
    public DbEnvironment role() {
        return environment;
    }

    /** 접속 테스트 결과 기록 */
    public void recordTest(boolean success, String serverVersion, Instant testedAt) {
        this.status = success ? ConnectionStatus.OK : ConnectionStatus.FAILED;
        if (serverVersion != null) {
            this.serverVersion = serverVersion;
        }
        this.lastTestedAt = testedAt;
    }

    /** 암호문(복호화는 SecretCipher가 한다). 응답·로그에 쓰지 않는다 */
    public String passwordCipher() {
        return passwordCipher;
    }

    private void apply(String name, String host, int port, String databaseName, String username,
                       SslMode sslMode, DbEnvironment environment, String description) {
        this.name = name;
        this.host = host;
        this.port = port;
        this.databaseName = databaseName;
        this.username = username;
        this.sslMode = sslMode;
        this.environment = environment;
        this.description = description;
    }
}
