package com.dbdbdeep.domain.targetdb.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * 사용자 SQL 오류의 위치와 제안. 프론트가 편집기에 밑줄과 제안을 표시하는 데 쓴다.
 *
 * @param sqlState PostgreSQL SQLState (예: 42601 문법 오류, 42703 없는 컬럼)
 * @param position 사용자가 보낸 SQL 원문 기준 오류 위치 (0부터, 문자 단위). 위치를 모르면 null
 * @param line     오류 줄 번호 (1부터)
 * @param column   오류 칸 번호 (1부터)
 * @param hint     PostgreSQL이 준 제안 (예: Perhaps you meant ...). 없으면 null
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record SqlErrorDetail(
        @Schema(description = "PostgreSQL SQLState(예: 42601 문법 오류, 42703 없는 컬럼)") String sqlState,
        @Schema(description = "SQL 원문 기준 오류 위치(0부터, 문자 단위). 모르면 null") Integer position,
        @Schema(description = "오류 줄 번호(1부터)") Integer line,
        @Schema(description = "오류 칸 번호(1부터)") Integer column,
        @Schema(description = "PostgreSQL 제안(예: Perhaps you meant ...). 없으면 null") String hint) {

    /** 원문 기준 위치(0부터)로 줄·칸을 계산해 생성. 위치가 원문 범위를 벗어나면 위치 정보 없이 생성 */
    public static SqlErrorDetail of(String sqlState, String originalSql, Integer position, String hint) {
        if (position == null || originalSql == null || position < 0 || position > originalSql.length()) {
            return new SqlErrorDetail(sqlState, null, null, null, hint);
        }
        int line = 1;
        int lineStart = 0;
        for (int i = 0; i < position; i++) {
            if (originalSql.charAt(i) == '\n') {
                line++;
                lineStart = i + 1;
            }
        }
        return new SqlErrorDetail(sqlState, position, line, position - lineStart + 1, hint);
    }
}
