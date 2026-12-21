package com.dbdbdeep.domain.toolsession.dto;

import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * MCP 도구 서버가 붙을 대상 DB. introspect 응답에만 들어간다(비밀번호 포함).
 * 받는 쪽은 메모리에만 두고 로그·감사 기록·파일에 남기지 않는다.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record TargetConnection(
        String targetId,
        /** staging | production */
        String environment,
        /** staging만 true */
        boolean allowExplainAnalyze,
        String host,
        int port,
        String database,
        String username,
        String password,
        /** JDBC URL의 sslmode. 없으면 null(드라이버 기본값) */
        String sslMode,
        /** Prometheus 지표 출처. 없으면 null(query_metrics를 열지 않음) */
        Metrics metrics,
        /** PG 로그 파일. 없으면 null(read_log를 열지 않음) */
        Logs logs
) {
    /** Prometheus 지표 출처 */
    public record Metrics(String prometheusUrl, String pgSelector, String nodeSelector, int scrapeSeconds) {
    }

    /** PG 로그 파일 위치 */
    public record Logs(String dir, String glob) {
    }

    /** 같은 대상이지만 실측(EXPLAIN ANALYZE)을 허용하지 않는 사본(장애 중 발급한 세션, #148) */
    public TargetConnection withoutExplainAnalyze() {
        return new TargetConnection(targetId, environment, false, host, port, database, username, password, sslMode,
                metrics, logs);
    }

    /** 로그에 실수로 찍혀도 비밀번호가 나가지 않게 한다 */
    @Override
    public String toString() {
        return "TargetConnection[targetId=%s, environment=%s, host=%s, port=%d, database=%s, username=%s]"
                .formatted(targetId, environment, host, port, database, username);
    }
}
