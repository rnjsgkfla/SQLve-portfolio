package com.dbdbdeep.domain.toolsession.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import java.util.Map;

/**
 * Query check 세션이 점검할 SQL. MCP 도구 서버의 Query check 도구는 SQL을 입력으로 받지 않고 이 값에 묶인다.
 * 세부 검사(한 문장 SELECT, $n 번호, 값 형식)는 MCP 도구 서버가 Query check API와 같은 규칙으로 한다.
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record CheckSpec(
        /** 점검할 SQL */
        @NotBlank String sql,
        /** $n 값. {"1": 값, ...}. 비우면 일반 계획만 */
        Map<String, Object> parameters,
        /** 목표 실행 시간(ms). 없으면 MCP 도구 서버 기본값 */
        @Positive Long latencyTargetMs
) {
}
