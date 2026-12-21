package com.dbdbdeep.domain.targetdb.exception;

import lombok.Getter;
import lombok.RequiredArgsConstructor;

/** SQL 안전 검사에서 거부한 이유. code는 API 오류 응답의 code로 그대로 나간다. */
@Getter
@RequiredArgsConstructor
public enum UnsafeSqlReason {
    EMPTY("SQL_EMPTY", "SQL을 입력해 주세요."),
    TOO_LONG("SQL_TOO_LONG", "SQL이 너무 깁니다."),
    SYNTAX("SQL_SYNTAX", "SQL을 읽을 수 없습니다."),
    NOT_SELECT("SQL_NOT_SELECT", "SELECT 또는 WITH로 시작하는 조회 쿼리만 분석할 수 있습니다."),
    EXPLAIN_GIVEN("SQL_EXPLAIN_GIVEN", "EXPLAIN은 자동으로 붙습니다. EXPLAIN 없이 쿼리만 넣어 주세요."),
    MULTIPLE_STATEMENTS("SQL_MULTIPLE_STATEMENTS", "쿼리는 한 번에 하나만 분석할 수 있습니다."),
    FORBIDDEN_KEYWORD("SQL_FORBIDDEN_KEYWORD", "데이터를 바꾸거나 잠글 수 있는 구문은 분석할 수 없습니다."),
    FORBIDDEN_FUNCTION("SQL_FORBIDDEN_FUNCTION", "서버 설정이나 세션에 영향을 주는 함수는 분석할 수 없습니다."),
    BIND_PARAMETER("SQL_BIND_PARAMETER", "바인드 변수(?, $1)를 실제 값으로 바꿔서 넣어 주세요."),
    READ_ONLY_VIOLATION("SQL_READ_ONLY_VIOLATION", "읽기 전용으로만 실행할 수 있어 데이터를 바꾸는 쿼리는 분석할 수 없습니다.");

    private final String code;
    private final String defaultMessage;
}
