package com.dbdbdeep.domain.connection.service;

import com.dbdbdeep.domain.connection.entity.SslMode;
import java.time.Duration;
import org.postgresql.ds.PGSimpleDataSource;

/**
 * 접속할 대상(평문 비밀번호 포함). 메모리에서만 쓰고 저장·로그·응답에 넣지 않는다.
 * toString은 비밀번호를 가린다.
 */
public record ConnectionTarget(String host, int port, String database, String username, String password,
                               SslMode sslMode) {

    private static final String APPLICATION_NAME = "dbdbdeep";

    /**
     * 드라이버 DataSource. URL 문자열을 조립하지 않고 속성으로 넘겨 DB 이름 등에 섞인 특수문자가 URL 옵션으로 해석되지 않게 한다.
     *
     * @param socketTimeout 0이면 무제한(분석 쿼리는 statement_timeout이 끊는다)
     */
    public PGSimpleDataSource dataSource(Duration connectTimeout, Duration socketTimeout) {
        return dataSource(connectTimeout, socketTimeout, Duration.ZERO);
    }

    /**
     * 잠금 대기 상한을 접속 옵션으로 건다. 이 연결로 도는 모든 조회(수집·스키마·실행계획)에 적용되고,
     * 사용자 SQL은 SET을 쓸 수 없어(SqlSafetyValidator) 바꿀 수 없다.
     *
     * @param lockTimeout 0이면 걸지 않는다
     */
    public PGSimpleDataSource dataSource(Duration connectTimeout, Duration socketTimeout, Duration lockTimeout) {
        PGSimpleDataSource ds = new PGSimpleDataSource();
        ds.setServerNames(new String[]{host});
        ds.setPortNumbers(new int[]{port});
        ds.setDatabaseName(database);
        ds.setUser(username);
        ds.setPassword(password);
        ds.setSslMode(sslMode.jdbcValue());
        ds.setApplicationName(APPLICATION_NAME);
        int connectSeconds = (int) Math.max(1, connectTimeout.toSeconds());
        ds.setConnectTimeout(connectSeconds);
        ds.setLoginTimeout(connectSeconds);
        ds.setSocketTimeout((int) socketTimeout.toSeconds());
        if (lockTimeout.isPositive()) {
            // lock_timeout=0은 무제한이라, 1ms보다 짧은 값(500us 등)은 1ms로 올린다
            ds.setOptions("-c lock_timeout=" + Math.max(1, lockTimeout.toMillis()));
        }
        return ds;
    }

    @Override
    public String toString() {
        return "ConnectionTarget[" + username + "@" + host + ":" + port + "/" + database + ", sslMode=" + sslMode + "]";
    }
}
