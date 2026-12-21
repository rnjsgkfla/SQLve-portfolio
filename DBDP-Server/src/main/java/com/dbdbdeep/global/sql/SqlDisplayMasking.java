package com.dbdbdeep.global.sql;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/**
 * 화면(API 응답)에 나가는 SQL 상수를 가릴지(#135). 기본은 끔: 에이전트(LLM)에는 원문이 들어가서 화면만 가리는 것은
 * 보호 효과가 없고 흐름만 복잡하게 만들었다(12-03 결정). 켜면 #69 규칙(sqlRef로 만든 분석이거나 본인 분석이 아니면 가림)대로 동작한다.
 *
 * <p>에이전트로 보내는 증거(장애 감지의 masked_sql 등)는 이 설정과 상관없이 {@link SqlMasker}를 직접 쓴다.
 */
@Component
public class SqlDisplayMasking {

    private final boolean enabled;

    public SqlDisplayMasking(@Value("${sql.masking.enabled:false}") boolean enabled) {
        this.enabled = enabled;
    }

    public boolean enabled() {
        return enabled;
    }

    /** #69 규칙으로 가려야 하는 응답(masked)이고 설정이 켜져 있을 때만 true */
    public boolean applies(boolean masked) {
        return enabled && masked;
    }

    /** 늘 가리던 응답(대시보드·ERD·장애)용 */
    public String sql(String text) {
        return enabled ? SqlMasker.sql(text) : text;
    }

    public String message(String text) {
        return enabled ? SqlMasker.message(text) : text;
    }

    public JsonNode json(JsonNode node) {
        return enabled ? SqlMasker.json(node) : node;
    }
}
