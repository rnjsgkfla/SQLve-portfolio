package com.dbdbdeep.domain.connection.service;

import com.dbdbdeep.domain.connection.config.ConnectionProperties;
import com.dbdbdeep.domain.connection.dto.ConnectionTestResponse;
import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import javax.net.ssl.SSLException;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/**
 * 접속 테스트. 풀 없이 연결 1개만 열고 닫는다.
 * 실패 메시지는 직접 만든 문구만 내보낸다(드라이버 메시지에 접속 정보가 섞일 수 있어서).
 */
@Slf4j
@Component
public class ConnectionTester {

    private static final Duration SOCKET_TIMEOUT = Duration.ofSeconds(10);
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    /** 시스템 스키마를 뺀 테이블 중 하나라도 쓰기 권한이 있는지 등 */
    private static final String PRIVILEGE_SQL = """
            select r.rolsuper,
                   exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                           where c.relkind in ('r', 'p')
                             and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
                             and has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')) as table_write,
                   has_database_privilege(current_database(), 'CREATE') as db_create,
                   exists (select 1 from pg_namespace n
                           where n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_toast%'
                             and has_schema_privilege(n.oid, 'CREATE')) as schema_create,
                   exists (select 1 from pg_extension where extname = 'pg_stat_statements') as pgss,
                   current_setting('server_version') as version
            from pg_roles r where r.rolname = current_user
            """;

    private final Duration connectTimeout;

    /** 의존성 주입 */
    public ConnectionTester(ConnectionProperties properties) {
        this.connectTimeout = properties.connectTimeout();
    }

    /** 접속해서 버전·권한·확장을 확인한다 */
    public ConnectionTestResponse test(ConnectionTarget target) {
        long start = System.nanoTime();
        try (Connection connection = target.dataSource(connectTimeout, SOCKET_TIMEOUT).getConnection();
             Statement st = connection.createStatement();
             ResultSet rs = st.executeQuery(PRIVILEGE_SQL)) {
            rs.next();
            List<String> reasons = new ArrayList<>();
            if (rs.getBoolean("rolsuper")) reasons.add("슈퍼유저 계정");
            if (rs.getBoolean("table_write")) reasons.add("테이블 INSERT/UPDATE/DELETE/TRUNCATE 권한");
            if (rs.getBoolean("db_create")) reasons.add("데이터베이스 CREATE 권한");
            if (rs.getBoolean("schema_create")) reasons.add("스키마 CREATE 권한");
            boolean pgss = rs.getBoolean("pgss");
            String version = rs.getString("version");
            String message = reasons.isEmpty() ? "접속에 성공했습니다."
                    : "접속에 성공했습니다. 쓰기 권한이 있는 계정입니다. 읽기 전용 계정을 권장합니다.";
            return new ConnectionTestResponse(true, null, message, version, reasons.isEmpty(), List.copyOf(reasons),
                    pgss, elapsed(start), now());
        } catch (SQLException e) {
            Failure f = classify(e);
            log.info("접속 테스트 실패 {} code={} sqlState={}", target, f.code(), e.getSQLState());
            return new ConnectionTestResponse(false, f.code(), f.message(), null, null, null, null, elapsed(start), now());
        }
    }

    record Failure(String code, String message) {
    }

    /** SQLState와 원인 예외로 분류 */
    static Failure classify(SQLException e) {
        String state = e.getSQLState() == null ? "" : e.getSQLState();
        if (state.equals("28P01") || state.equals("28000")) {
            return new Failure("AUTH_FAILED", "사용자 이름 또는 비밀번호가 맞지 않거나 접속이 허용되지 않은 계정입니다.");
        }
        if (state.equals("3D000")) {
            return new Failure("DATABASE_NOT_FOUND", "데이터베이스가 없습니다. database 이름을 확인하세요.");
        }
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof SSLException) {
                return new Failure("SSL_FAILED", "SSL 연결에 실패했습니다. sslMode 설정을 확인하세요.");
            }
            if (t instanceof SocketTimeoutException) {
                return timeout();
            }
            if (t instanceof UnknownHostException || t instanceof ConnectException || t instanceof NoRouteToHostException) {
                return unreachable();
            }
        }
        String msg = e.getMessage() == null ? "" : e.getMessage().toLowerCase();
        if (msg.contains("ssl")) {
            return new Failure("SSL_FAILED", "SSL 연결에 실패했습니다. sslMode 설정을 확인하세요.");
        }
        if (msg.contains("timed out") || msg.contains("timeout")) {
            return timeout();
        }
        if (state.startsWith("08")) {
            return unreachable();
        }
        return new Failure("CONNECTION_FAILED", "DB에 접속하지 못했습니다. 입력값을 확인하세요.");
    }

    private static Failure timeout() {
        return new Failure("TIMEOUT", "응답 시간이 초과됐습니다. 방화벽·보안그룹에서 포트가 열려 있는지 확인하세요.");
    }

    private static Failure unreachable() {
        return new Failure("HOST_UNREACHABLE", "서버에 연결할 수 없습니다. host와 port를 확인하세요.");
    }

    private static long elapsed(long start) {
        return (System.nanoTime() - start) / 1_000_000;
    }

    private static java.time.OffsetDateTime now() {
        return Instant.now().atZone(SEOUL).toOffsetDateTime();
    }
}
