package com.dbdbdeep.domain.monitoring.service;

import com.dbdbdeep.domain.targetdb.config.TargetDbProperties;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Prometheus가 수집하는 대상 DB 서버(host:port)와 그 시계열을 고르는 라벨(#188).
 * <ul>
 *   <li>기본 대상: {@code target-db.url}의 서버(스테이징). 분석·실측이 도는 곳</li>
 *   <li>모니터링 대상: {@code target-db.metrics.monitored-server}(운영). 대시보드 자원 지표·장애 감지가 보는 곳.
 *       비면 기본 대상과 같다</li>
 * </ul>
 * 두 서버가 다르면 Prometheus 수집 설정의 {@code target} 라벨로 시계열을 나눈다. 라벨 값은 서버의 호스트 이름
 * (k8s Service 이름, 예: target-db, db-example)이다. 서버가 하나면 라벨 없이 전부 합친다(로컬 등 기존 동작).
 */
public final class MetricTargets {

    private static final Pattern JDBC_SERVER = Pattern.compile("^jdbc:postgresql://([^:/?,]+)(?::(\\d+))?(?:/|$)");
    private static final Pattern SERVER = Pattern.compile("^([^:/?,\\s]+)(?::(\\d+))?$");

    private static final Pattern IPV4 = Pattern.compile("^\\d{1,3}(\\.\\d{1,3}){3}$");

    private final String defaultServer;
    private final String monitoredServer;

    public MetricTargets(TargetDbProperties properties) {
        this(server(properties.url()),
                properties.metrics() == null ? null : properties.metrics().monitoredServer());
    }

    public MetricTargets(String defaultServer, String monitoredServer) {
        this.defaultServer = defaultServer;
        String m = normalize(monitoredServer);
        this.monitoredServer = m.isEmpty() ? defaultServer : m;
    }

    /** 분석·실측이 도는 기본 대상(스테이징) */
    public String defaultServer() {
        return defaultServer;
    }

    /** 대시보드 자원 지표·장애 감지 대상(운영). 설정이 없으면 기본 대상 */
    public String monitoredServer() {
        return monitoredServer;
    }

    /** Prometheus가 이 서버를 수집하는지 */
    public boolean collected(String server) {
        return !server.isEmpty() && (server.equals(defaultServer) || server.equals(monitoredServer));
    }

    /** 이 서버 시계열의 target 라벨 값. 수집 서버가 하나면 null(라벨로 거르지 않음) */
    public String label(String server) {
        if (defaultServer.equals(monitoredServer) || !collected(server)) {
            return null;
        }
        return server.substring(0, server.lastIndexOf(':'));
    }

    /** 기본 대상과 모니터링 대상이 같은 서버인지(로컬 단일 DB 등) */
    public boolean single() {
        return sameServer(defaultServer, monitoredServer);
    }

    /**
     * 두 host:port가 같은 서버인지(#192). host는 첫 점 앞의 짧은 이름으로 맞춘다
     */
    public static boolean sameServer(String a, String b) {
        String x = shortServer(a);
        return !x.isEmpty() && x.equals(shortServer(b));
    }

    private static String shortServer(String server) {
        String s = normalize(server);
        if (s.isEmpty()) {
            return s;
        }
        int colon = s.lastIndexOf(':');
        String host = s.substring(0, colon);
        int dot = host.indexOf('.');
        return dot < 0 || IPV4.matcher(host).matches() ? s : host.substring(0, dot) + s.substring(colon);
    }

    /** host·port → host:port(소문자) */
    public static String server(String host, int port) {
        return host == null ? "" : host.toLowerCase(Locale.ROOT) + ":" + port;
    }

    /** jdbc:postgresql://host:port/db → host:port. 형식이 다르면 빈 문자열 */
    public static String server(String jdbcUrl) {
        Matcher m = jdbcUrl == null ? null : JDBC_SERVER.matcher(jdbcUrl);
        return m != null && m.find()
                ? m.group(1).toLowerCase(Locale.ROOT) + ":" + (m.group(2) == null ? "5432" : m.group(2)) : "";
    }

    /** host 또는 host:port → host:port. 비거나 형식이 다르면 빈 문자열 */
    static String normalize(String value) {
        Matcher m = value == null ? null : SERVER.matcher(value.trim());
        return m != null && m.matches()
                ? m.group(1).toLowerCase(Locale.ROOT) + ":" + (m.group(2) == null ? "5432" : m.group(2)) : "";
    }
}
