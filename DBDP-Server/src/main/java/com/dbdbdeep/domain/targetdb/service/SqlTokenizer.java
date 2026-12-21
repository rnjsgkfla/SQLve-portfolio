package com.dbdbdeep.domain.targetdb.service;

import com.dbdbdeep.domain.targetdb.exception.UnsafeSqlException;
import com.dbdbdeep.domain.targetdb.exception.UnsafeSqlReason;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * PostgreSQL SQL을 검사용 토큰으로 나눈다. 주석은 버리고, 문자열과 따옴표 식별자는 한 덩어리로 묶는다.
 *
 * <p>문법 전체를 해석하지는 않는다. 키워드가 문자열·주석·식별자 안에 있을 때 오판하지 않는 것이 목적이다.
 */
final class SqlTokenizer {

    private final String sql;
    private int pos;

    /** 토큰화할 SQL 지정 */
    private SqlTokenizer(String sql) {
        this.sql = sql;
    }

    /** SQL → 토큰 목록 (외부 진입점) */
    static List<SqlToken> tokenize(String sql) {
        return new SqlTokenizer(sql).run();
    }

    /** 처음부터 끝까지 읽으며 토큰 생성 */
    private List<SqlToken> run() {
        List<SqlToken> tokens = new ArrayList<>();
        while (pos < sql.length()) {
            int start = pos;
            int before = tokens.size();
            readOne(tokens);
            if (tokens.size() > before) {
                tokens.set(before, tokens.get(before).at(start, pos));
            }
        }
        return tokens;
    }

    /** 현재 위치에서 토큰 하나(공백·주석이면 건너뜀) */
    private void readOne(List<SqlToken> tokens) {
        {
            char c = sql.charAt(pos);
            if (Character.isWhitespace(c)) {
                pos++;
            } else if (c == '-' && peek(1) == '-') {
                skipLineComment();
            } else if (c == '/' && peek(1) == '*') {
                skipBlockComment();
            } else if (c == '\'') {
                tokens.add(readString(false));
            } else if (c == '"') {
                tokens.add(readQuotedIdentifier());
            } else if (c == '$') {
                tokens.add(readDollar());
            } else if (c == '?') {
                pos++;
                tokens.add(new SqlToken(SqlToken.Type.QUESTION_MARK, "?"));
            } else if (c == ';') {
                pos++;
                tokens.add(new SqlToken(SqlToken.Type.SEMICOLON, ";"));
            } else if (isWordStart(c)) {
                tokens.add(readWordOrPrefixedString());
            } else if (Character.isDigit(c) || (c == '.' && Character.isDigit(peek(1)))) {
                tokens.add(readNumber());
            } else {
                pos++;
                tokens.add(new SqlToken(SqlToken.Type.SYMBOL, String.valueOf(c)));
            }
        }
    }

    /** 현재 위치 + offset의 글자 (끝이면 \0) */
    private char peek(int offset) {
        int i = pos + offset;
        return i < sql.length() ? sql.charAt(i) : '\0';
    }

    /** -- 주석을 줄 끝까지 건너뜀 */
    private void skipLineComment() {
        while (pos < sql.length() && sql.charAt(pos) != '\n') {
            pos++;
        }
    }

    /** PostgreSQL 블록 주석은 중첩될 수 있다. */
    private void skipBlockComment() {
        int depth = 0;
        while (pos < sql.length()) {
            if (sql.charAt(pos) == '/' && peek(1) == '*') {
                depth++;
                pos += 2;
            } else if (sql.charAt(pos) == '*' && peek(1) == '/') {
                depth--;
                pos += 2;
                if (depth == 0) {
                    return;
                }
            } else {
                pos++;
            }
        }
        throw syntax("주석(/* */)이 닫히지 않았습니다.");
    }

    /** '...' 문자열. ''는 따옴표 하나. escape가 true면 E'...'처럼 백슬래시 이스케이프도 처리한다. */
    private SqlToken readString(boolean escape) {
        int start = pos;
        pos++;
        while (pos < sql.length()) {
            char c = sql.charAt(pos);
            if (escape && c == '\\') {
                pos += 2;
            } else if (c == '\'') {
                if (peek(1) == '\'') {
                    pos += 2;
                } else {
                    pos++;
                    return new SqlToken(SqlToken.Type.STRING, sql.substring(start, pos));
                }
            } else {
                pos++;
            }
        }
        throw syntax("작은따옴표(')가 닫히지 않았습니다.");
    }

    /** "..." 식별자 읽기 ("" 이스케이프 처리) */
    private SqlToken readQuotedIdentifier() {
        int start = pos;
        pos++;
        while (pos < sql.length()) {
            if (sql.charAt(pos) == '"') {
                if (peek(1) == '"') {
                    pos += 2;
                } else {
                    pos++;
                    return new SqlToken(SqlToken.Type.QUOTED_IDENTIFIER, sql.substring(start, pos));
                }
            } else {
                pos++;
            }
        }
        throw syntax("큰따옴표(\")가 닫히지 않았습니다.");
    }

    /** $1(위치 파라미터), $$...$$ / $tag$...$tag$(달러 인용 문자열), 그 밖의 $는 기호. */
    private SqlToken readDollar() {
        int start = pos;
        if (Character.isDigit(peek(1))) {
            pos++;
            while (pos < sql.length() && Character.isDigit(sql.charAt(pos))) {
                pos++;
            }
            return new SqlToken(SqlToken.Type.POSITIONAL_PARAMETER, sql.substring(start, pos));
        }
        int tagEnd = pos + 1;
        if (tagEnd < sql.length() && isWordStart(sql.charAt(tagEnd))) {
            while (tagEnd < sql.length() && isTagPart(sql.charAt(tagEnd))) {
                tagEnd++;
            }
        }
        if (tagEnd < sql.length() && sql.charAt(tagEnd) == '$') {
            String tag = sql.substring(pos, tagEnd + 1);
            int close = sql.indexOf(tag, tagEnd + 1);
            if (close < 0) {
                throw syntax("달러 인용 문자열(" + tag + ")이 닫히지 않았습니다.");
            }
            pos = close + tag.length();
            return new SqlToken(SqlToken.Type.STRING, sql.substring(start, pos));
        }
        pos++;
        return new SqlToken(SqlToken.Type.SYMBOL, "$");
    }

    /** 단어를 읽는다. E'...', B'...', X'...', N'...'처럼 한 글자 접두사가 붙은 문자열이면 문자열로 읽는다. */
    private SqlToken readWordOrPrefixedString() {
        char first = sql.charAt(pos);
        if (peek(1) == '\'' && "eEbBxXnN".indexOf(first) >= 0) {
            pos++;
            return readString(first == 'e' || first == 'E');
        }
        int start = pos;
        while (pos < sql.length() && isWordPart(sql.charAt(pos))) {
            pos++;
        }
        return new SqlToken(SqlToken.Type.WORD, sql.substring(start, pos).toLowerCase(Locale.ROOT));
    }

    /** 숫자 리터럴 읽기 */
    private SqlToken readNumber() {
        int start = pos;
        while (pos < sql.length() && (Character.isLetterOrDigit(sql.charAt(pos)) || sql.charAt(pos) == '.'
                || sql.charAt(pos) == '_')) {
            pos++;
        }
        return new SqlToken(SqlToken.Type.NUMBER, sql.substring(start, pos));
    }

    /** 단어 첫 글자 여부 (문자, _) */
    private static boolean isWordStart(char c) {
        return Character.isLetter(c) || c == '_';
    }

    /** 단어 중간 글자 여부 (문자, 숫자, _, $) */
    private static boolean isWordPart(char c) {
        return Character.isLetterOrDigit(c) || c == '_' || c == '$';
    }

    /** 달러 인용 태그 글자 여부 */
    private static boolean isTagPart(char c) {
        return Character.isLetterOrDigit(c) || c == '_';
    }

    /** SYNTAX 사유 예외 생성 */
    private static UnsafeSqlException syntax(String message) {
        return new UnsafeSqlException(UnsafeSqlReason.SYNTAX, message);
    }
}
