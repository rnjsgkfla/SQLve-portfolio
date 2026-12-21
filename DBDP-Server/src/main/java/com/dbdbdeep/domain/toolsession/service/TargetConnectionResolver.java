package com.dbdbdeep.domain.toolsession.service;

import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.connection.crypto.SecretCipher;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.entity.DbEnvironment;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.exception.MasterKeyMissingException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.monitoring.service.MetricTargets;
import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;
import com.dbdbdeep.domain.toolsession.dto.TargetConnection;
import java.net.URI;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * 도구 세션의 대상 DB 접속 정보를 만든다.
 * 대상 ID가 "default"면 설정 파일의 대상 DB, 그 밖에는 등록된 연결 ID(db_connection)이며 비밀번호를 복호화해 넣는다.
 * 등록된 연결은 연결의 환경을 따르며, 스테이징만 EXPLAIN ANALYZE를 허용한다.
 *
 * <p>설정 URL은 앱 시작 때 한 번 해석한다. 형식이 틀리면 introspect가 500을 내는 대신 앱이 뜨지 않는다.
 */
@Component
public class TargetConnectionResolver {

    /** 설정 파일 대상의 ID. 등록된 연결은 연결 ID(UUID 문자열) */
    public static final String DEFAULT_TARGET_ID = "default";

    private static final String JDBC_PREFIX = "jdbc:postgresql://";
    private static final int DEFAULT_PORT = 5432;

    private final TargetConnection defaultTarget;
    private final String defaultDbKey;
    private final AnalysisRequestRepository analysisRepository;
    private final DbConnectionRepository connectionRepository;
    private final SecretCipher cipher;
    private final MetricTargets metricTargets;

    public TargetConnectionResolver(TargetDbProperties properties, AnalysisRequestRepository analysisRepository,
                                    DbConnectionRepository connectionRepository, SecretCipher cipher) {
        this.defaultTarget = parse(properties);
        this.defaultDbKey = isBlank(properties.dbKey()) ? DEFAULT_TARGET_ID : properties.dbKey().trim();
        this.analysisRepository = analysisRepository;
        this.connectionRepository = connectionRepository;
        this.cipher = cipher;
        this.metricTargets = new MetricTargets(properties);
    }

    /** 분석이 쓴 연결을 대상으로 한다. 분석이 없거나 연결 없이 접수됐으면 기본 대상 */
    public String targetIdFor(UUID analysisId) {
        if (analysisId == null) {
            return DEFAULT_TARGET_ID;
        }
        return analysisRepository.findById(analysisId)
                .map(AnalysisRequest::getConnectionId)
                .map(UUID::toString)
                .orElse(DEFAULT_TARGET_ID);
    }

    /**
     * 대상의 DB 식별자. 같은 물리 DB를 가리키는 대상끼리 같다. 식별자가 없는 연결이나 모르는 대상은 대상 ID 자체를 쓴다
     * (그 대상만의 범위).
     */
    public String dbKeyOf(String targetId) {
        if (DEFAULT_TARGET_ID.equals(targetId)) {
            return defaultDbKey;
        }
        try {
            return connectionRepository.findById(UUID.fromString(targetId))
                    .map(DbConnection::getDbKey).filter(key -> !isBlank(key)).orElse(targetId);
        } catch (IllegalArgumentException | NullPointerException e) {
            return targetId;
        }
    }

    /** DB 식별자가 같은 대상 ID들(기본 대상과 등록된 연결). 식별자가 없는 연결은 자기 UUID가 식별자다 */
    public List<String> targetsWithDbKey(String dbKey) {
        Set<String> targets = new LinkedHashSet<>();
        if (defaultDbKey.equals(dbKey)) {
            targets.add(DEFAULT_TARGET_ID);
        }
        connectionRepository.findAllByDbKey(dbKey).forEach(c -> targets.add(c.getId().toString()));
        try {
            UUID id = UUID.fromString(dbKey);
            connectionRepository.findById(id).filter(c -> isBlank(c.getDbKey()))
                    .ifPresent(c -> targets.add(id.toString()));
        } catch (IllegalArgumentException e) {
            // UUID가 아닌 식별자
        }
        return List.copyOf(targets);
    }

    /** Staging sibling of a registered production connection, scoped to its service. */
    public java.util.Optional<String> stagingPeer(String targetId) {
        return connectionRepository.findById(UUID.fromString(targetId))
                .filter(c -> c.getEnvironment() == DbEnvironment.PRODUCTION)
                .flatMap(c -> connectionRepository.findByServiceIdAndEnvironment(c.getServiceId(), DbEnvironment.STAGING))
                .map(c -> c.getId().toString());
    }

    /** 기본 대상 ID */
    public String defaultTargetId() {
        return DEFAULT_TARGET_ID;
    }

    /**
     * 대상 ID의 접속 정보.
     *
     * @throws ConnectionNotFoundException 없는(삭제된) 연결
     * @throws MasterKeyMissingException 마스터 키가 없어 비밀번호를 풀 수 없음
     */
    public TargetConnection resolve(String targetId) {
        if (DEFAULT_TARGET_ID.equals(targetId)) {
            return defaultTarget;
        }
        UUID id;
        try {
            id = UUID.fromString(targetId);
        } catch (IllegalArgumentException | NullPointerException e) {
            throw new ConnectionNotFoundException();
        }
        DbConnection c = connectionRepository.findById(id).orElseThrow(ConnectionNotFoundException::new);
        if (!cipher.available()) {
            throw new MasterKeyMissingException();
        }
        return new TargetConnection(targetId, c.getEnvironment().name().toLowerCase(Locale.ROOT),
                c.getEnvironment().measureAllowed(), c.getHost(), c.getPort(), c.getDatabaseName(),
                c.getUsername(), cipher.decrypt(c.passwordCipher()), c.getSslMode().jdbcValue(), metricsFor(c), null);
    }

    /**
     * 등록 연결이 설정 파일의 기본 대상과 같은 DB면 기본 대상의 Prometheus 지표를 붙인다(#111). 같은 DB는 DB 식별자가 같거나
     * 호스트·포트·DB 이름이 같은 경우다. 다른 DB면 지표 출처를 모르므로 null(query_metrics를 열지 않음).
     * 스테이징·운영 두 서버를 수집하면(#188) 연결의 서버로 target 라벨을 골라 그 서버의 지표만 붙인다. 운영은 스테이징과
     * DB 식별자가 같아도(같은 스키마) 다른 서버이므로 주소를 먼저 본다.
     * 로그는 연결마다 위치가 달라 붙이지 않는다.
     */
    TargetConnection.Metrics metricsFor(DbConnection c) {
        if (defaultTarget.metrics() == null) {
            return null;
        }
        String label = metricTargets.label(MetricTargets.server(c.getHost(), c.getPort()));
        if (label != null) {
            return labeled(defaultTarget.metrics(), label);
        }
        boolean sameKey = !isBlank(c.getDbKey()) && c.getDbKey().trim().equals(defaultDbKey);
        boolean sameAddress = defaultTarget.host().equalsIgnoreCase(c.getHost()) && defaultTarget.port() == c.getPort()
                && defaultTarget.database().equals(c.getDatabaseName());
        return sameKey || sameAddress ? defaultTarget.metrics() : null;
    }

    /** 설정을 접속 정보로 바꾼다. 형식이 틀리면 IllegalStateException */
    static TargetConnection parse(TargetDbProperties properties) {
        String url = properties.url();
        if (url == null || !url.startsWith(JDBC_PREFIX)) {
            throw new IllegalStateException("target-db.url은 jdbc:postgresql://로 시작해야 합니다");
        }
        URI uri;
        try {
            // 여러 호스트(host1,host2) 형식은 지원하지 않는다
            uri = URI.create("postgresql://" + url.substring(JDBC_PREFIX.length()));
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("target-db.url 형식이 올바르지 않습니다", e);
        }
        String database = uri.getPath() == null ? "" : uri.getPath().replaceFirst("^/", "");
        if (uri.getHost() == null || database.isBlank()) {
            throw new IllegalStateException("target-db.url에 호스트와 데이터베이스 이름이 있어야 합니다(여러 호스트 형식 미지원)");
        }
        return new TargetConnection(
                DEFAULT_TARGET_ID,
                properties.environment().name().toLowerCase(Locale.ROOT),
                properties.environment() == TargetDbProperties.Environment.STAGING,
                uri.getHost(),
                uri.getPort() > 0 ? uri.getPort() : DEFAULT_PORT,
                database,
                properties.username(),
                properties.password(),
                queryParameter(uri.getRawQuery(), "sslmode"),
                metrics(properties.metrics(), new MetricTargets(properties)),
                logs(properties.logs()));
    }

    /** 수집 서버가 둘이면 선택자를 비워 둔 경우 기본 대상의 target 라벨로 채운다(두 서버 지표가 섞이지 않게, #188) */
    private static TargetConnection.Metrics metrics(TargetDbProperties.Metrics m, MetricTargets targets) {
        if (m == null || isBlank(m.prometheusUrl())) {
            return null;
        }
        TargetConnection.Metrics base = new TargetConnection.Metrics(m.prometheusUrl(), blankToNull(m.pgSelector()),
                blankToNull(m.nodeSelector()), m.scrapeSeconds());
        String label = targets.label(targets.defaultServer());
        return label == null || base.pgSelector() != null ? base : labeled(base, label);
    }

    /** 같은 Prometheus에서 target 라벨로 한 서버의 시계열만 고르는 선택자(라벨 조건, 예: target="db-example") */
    private static TargetConnection.Metrics labeled(TargetConnection.Metrics m, String label) {
        String selector = "target=\"" + label + "\"";
        return new TargetConnection.Metrics(m.prometheusUrl(), selector, selector, m.scrapeSeconds());
    }

    private static TargetConnection.Logs logs(TargetDbProperties.Logs l) {
        if (l == null || isBlank(l.dir())) {
            return null;
        }
        return new TargetConnection.Logs(l.dir(), isBlank(l.glob()) ? "*.log" : l.glob());
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }

    private static String blankToNull(String s) {
        return isBlank(s) ? null : s;
    }

    /** 쿼리스트링에서 값 하나 */
    private static String queryParameter(String query, String name) {
        if (query == null) {
            return null;
        }
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq > 0 && pair.substring(0, eq).equalsIgnoreCase(name)) {
                return pair.substring(eq + 1);
            }
        }
        return null;
    }
}
