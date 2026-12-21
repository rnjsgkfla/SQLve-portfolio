package com.dbdbdeep.domain.targetdb.dto;

/** EXPLAIN 방식. ESTIMATED는 실행하지 않고 계획만, MEASURED는 실제로 실행해 측정한다. */
public enum ExplainMode {
    ESTIMATED("EXPLAIN (FORMAT JSON) "),
    MEASURED("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "),
    /**
     * 실행하지 않고 쿼리 식별자(Query Identifier = pg_stat_statements.queryid)만 얻는다(#126).
     * 계획 JSON이 달라지므로 분석·에이전트에 넘기는 계획에는 쓰지 않는다
     */
    IDENTIFY("EXPLAIN (VERBOSE, FORMAT JSON) ");

    private final String prefix;

    /** SQL 앞에 붙일 EXPLAIN 문 지정 */
    ExplainMode(String prefix) {
        this.prefix = prefix;
    }

    /** SQL 앞에 붙일 EXPLAIN 문 */
    public String prefix() {
        return prefix;
    }
}
