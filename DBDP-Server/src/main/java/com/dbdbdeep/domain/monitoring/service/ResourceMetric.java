package com.dbdbdeep.domain.monitoring.service;

/**
 * 조회할 수 있는 지표(PromQL 화이트리스트). 사용자 입력은 PromQL에 들어가지 않는다.
 * CPU·메모리는 process-exporter가 대상 DB 컨테이너의 postgres 프로세스를 묶어 모은 값이다.
 */
public enum ResourceMetric {
    /** postgres 프로세스 전체 CPU 사용량(코어). %s = rate 창 */
    CPU("cpu", "cores", "sum(rate(namedprocess_namegroup_cpu_seconds_total{groupname=\"postgres\",__T__}[%s]))"),
    /** postgres 프로세스 메모리. 공유 버퍼가 프로세스마다 중복 집계되지 않도록 PSS(proportionalResident)를 쓴다 */
    MEMORY("memory", "bytes", "sum(namedprocess_namegroup_memory_bytes{groupname=\"postgres\",memtype=\"proportionalResident\",__T__})"),
    /** 접속 수(postgres_exporter) */
    CONNECTIONS("connections", "count", "sum(pg_stat_database_numbackends{__T__})"),
    /**
     * PostgreSQL이 공유 버퍼에 없어 읽어 온 양(blks_read × 8KB, postgres_exporter). 튄 구간 원인의 "DB 디스크 읽기"와 같은 정의다.
     * OS 캐시에서 온 읽기도 포함한다. 프로세스의 read_bytes는 저장장치에서 읽은 것만 세서 캐시가 넉넉한 DB에서는 늘 0이다
     * (12-01 target-db 실측, 인덱스 없는 조회 폭주 중에도 0). #85
     */
    DISK_READ("disk_read", "bytes/s", "sum(rate(pg_stat_database_blks_read{__T__}[%s])) * 8192");

    /** 접속 수의 100% 기준. 라벨로 거르지 않는 형태(기존 호출용) */
    public static final String MAX_CONNECTIONS = "max(pg_settings_max_connections)";

    /** 시계열 선택자 안에서 target 라벨이 들어갈 자리 */
    private static final String TARGET = "__T__";

    private final String key;
    private final String unit;
    private final String promql;

    ResourceMetric(String key, String unit, String promql) {
        this.key = key;
        this.unit = unit;
        this.promql = promql;
    }

    public String key() {
        return key;
    }

    public String unit() {
        return unit;
    }

    /** rate 창을 채운 PromQL(라벨로 거르지 않음) */
    public String promql(String rateWindow) {
        return promql(rateWindow, null);
    }

    /** rate 창을 채우고 target 라벨이 있으면 그 대상의 시계열만 고른 PromQL(#188) */
    public String promql(String rateWindow, String target) {
        String q = withTarget(promql, target);
        return q.contains("%s") ? q.formatted(rateWindow) : q;
    }

    /** 접속 수의 100% 기준(대상의 max_connections) */
    public static String maxConnections(String target) {
        return target == null ? MAX_CONNECTIONS : "max(pg_settings_max_connections{target=\"" + target + "\"})";
    }

    /** {@code __T__} 자리에 target 라벨을 넣는다. target이 없으면 자리를 지운다(앞 쉼표 포함) */
    static String withTarget(String template, String target) {
        if (target == null) {
            return template.replace("," + TARGET, "").replace("{" + TARGET + "}", "").replace(TARGET, "");
        }
        String label = "target=\"" + target + "\"";
        return template.replace("," + TARGET, "," + label).replace(TARGET, label);
    }
}
