package com.dbdbdeep.domain.toolsession.entity;

import com.fasterxml.jackson.annotation.JsonValue;

/** 도구 세션 목적. MCP 도구 서버가 이 값으로 열 도구를 정한다 */
public enum ToolSessionPurpose {
    /** Monitoring Agent: 장애 조사 (help, execute_sql, explain_plan + 출처가 있으면 query_metrics, read_log) */
    INCIDENT("incident"),
    /** Query check Agent: 점검 SQL 하나에 묶인 4개 도구 */
    QUERY_CHECK("query_check"),
    /** Rewrite: 원본 SQL·바인딩 하나에 묶인 complete_rewrite_context, compare_rewrite (DBDP-MCP#29) */
    REWRITE("rewrite");

    private final String value;

    ToolSessionPurpose(String value) {
        this.value = value;
    }

    /** JSON 값(소문자). 요청 해석에도 같은 값을 쓴다 */
    @JsonValue
    public String value() {
        return value;
    }
}
