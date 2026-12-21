package com.dbdbdeep.domain.targetdb.config;

import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.util.unit.DataSize;
import org.springframework.validation.annotation.Validated;

/**
 * 분석 대상 DB 접속 설정. 1-A는 환경변수로 대상 DB 1개를 고정한다.
 */
@Validated
@ConfigurationProperties("target-db")
public record TargetDbProperties(
        @NotBlank String url,
        @NotBlank String username,
        @NotBlank String password,
        @Min(1) int maximumPoolSize,
        @NotBlank String statementTimeout,
        /** 분석할 SQL의 최대 글자 수. */
        @DefaultValue("100000") @Min(1) int maxSqlLength,
        /**
         * 대상 DB 환경. production이면 실측(EXPLAIN ANALYZE)을 하지 않고 예상 계획만 쓴다.
         * 백엔드 분석 파이프라인과 MCP 도구 서버가 같은 값을 따른다. 접속 정보 등록(B3) 뒤에는 연결마다 따로 둔다.
         */
        @DefaultValue("staging") @NotNull Environment environment,
        /** 이 대상의 Prometheus 지표 출처. prometheusUrl이 비면 없음(MCP의 query_metrics를 열지 않음) */
        Metrics metrics,
        /** 이 대상의 PostgreSQL 로그 파일. dir이 비면 없음(MCP의 read_log를 열지 않음) */
        Logs logs,
        /**
         * 이 대상의 DB 식별자. 같은 DB를 등록한 연결의 dbKey와 같게 두면 Rewrite 승인 사례를 서로 다시 쓴다.
         * 비면 "default"
         */
        String dbKey
) {
    /** 대상 DB 환경 */
    public enum Environment { STAGING, PRODUCTION }

    /**
     * Prometheus 지표 출처
     *
     * @param prometheusUrl  Prometheus 주소(예: http://prometheus:9090)
     * @param pgSelector     postgres_exporter 시계열 선택자(예: {instance="target-db:9187"})
     * @param nodeSelector   node_exporter 시계열 선택자
     * @param scrapeSeconds  수집 주기(초). rate() 창 계산에 쓴다
     * @param cpuLimitCores  대상 DB 컨테이너의 CPU 한도(코어). 자원 지표의 100% 기준. Prometheus에 컨테이너 한도 지표가
     *                       없어 설정으로 받는다(#85). 없으면 null
     * @param memoryLimit    대상 DB 컨테이너의 메모리 한도(예: 4GB). 없으면 null
     * @param monitoredServer 대시보드 자원 지표·장애 감지가 보는 서버(host:port, 운영 DB, #188). 비면 기본 대상(url) 서버.
     *                        기본 대상과 다르면 Prometheus의 target 라벨(호스트 이름)로 두 서버의 시계열을 나눈다.
     *                        cpuLimitCores·memoryLimit은 이 서버의 컨테이너 한도로 둔다
     */
    public record Metrics(String prometheusUrl, String pgSelector, String nodeSelector,
                          @DefaultValue("15") @Min(1) int scrapeSeconds,
                          Double cpuLimitCores, DataSize memoryLimit, String monitoredServer) {
    }

    /**
     * PostgreSQL 로그 파일 위치. MCP 도구 서버가 직접 읽을 수 있는 경로(같은 호스트나 마운트)여야 한다.
     *
     * @param dir  로그 디렉터리
     * @param glob 파일 패턴(예: postgresql-*.log)
     */
    public record Logs(String dir, @DefaultValue("*.log") String glob) {
    }
}
