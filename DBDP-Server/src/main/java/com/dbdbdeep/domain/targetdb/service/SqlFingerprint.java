package com.dbdbdeep.domain.targetdb.service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.Set;

/**
 * 상수·파라미터와 서식을 뺀 SQL 문장 지문(#126 리뷰). 분석한 SQL과 pg_stat_statements의 정규화 문장을 맞추는 데 쓴다.
 *
 * <p>같은 문장이라도 상수로 실행했는지, 바인드(JDBC PreparedStatement 등)로 실행했는지, 바인드 형이 int4인지 int8인지에 따라
 * queryid가 다르다. pg_stat_statements의 문장은 이 경우들이 모두 {@code $n}으로 같아서, 문장으로 맞추면 다 잡힌다.
 *
 * <ul>
 *   <li>문자열·숫자·{@code $n}·{@code ?}·{@code true}/{@code false}/{@code null} → {@code ?}. 주석과 공백 차이, 끝의 {@code ;}는 무시한다</li>
 *   <li>단어는 소문자. 따옴표 식별자는 그대로</li>
 *   <li>{@code = -1}처럼 상수 앞의 부호는 뺀다(PostgreSQL이 상수 하나로 본다)</li>
 *   <li>{@code ?::bigint}처럼 자리표시 뒤의 형 변환은 뺀다(앱이 바인드에 형을 붙이는 경우). {@code timestamp with time zone},
 *   {@code double precision}, {@code numeric(10,2)}, {@code int[]}처럼 여러 토큰인 형 이름도 통째로 뺀다</li>
 *   <li>{@code (?, ?, ?)}는 {@code (?)}로 줄인다(PostgreSQL 18은 IN 목록 상수를 하나로 묶어 기록한다)</li>
 * </ul>
 */
public final class SqlFingerprint {

    private static final String PLACEHOLDER = "?";
    private static final Set<String> LITERAL_WORDS = Set.of("true", "false", "null");
    /** 형 이름 첫 단어 뒤에 이어지는 단어(double precision, character varying, bit varying) */
    private static final Set<String> TYPE_WORDS = Set.of("precision", "varying");

    private SqlFingerprint() {
    }

    /** 지문(SHA-256 앞 16바이트, 16진수 32자). 토큰으로 나눌 수 없는 SQL이면 비어 있다 */
    public static Optional<String> of(String sql) {
        if (sql == null || sql.isBlank()) {
            return Optional.empty();
        }
        try {
            String normalized = normalize(sql);
            return normalized.isEmpty() ? Optional.empty() : Optional.of(hash(normalized));
        } catch (RuntimeException e) {
            return Optional.empty();
        }
    }

    /** 지문을 만들기 전의 정규화 문장(테스트·디버깅용) */
    static String normalize(String sql) {
        List<String> out = new ArrayList<>();
        List<SqlToken> tokens = SqlTokenizer.tokenize(sql);
        for (int i = 0; i < tokens.size(); i++) {
            SqlToken t = tokens.get(i);
            switch (t.type()) {
                case STRING, NUMBER, POSITIONAL_PARAMETER, QUESTION_MARK -> placeholder(out);
                case WORD -> {
                    if (LITERAL_WORDS.contains(t.text())) {
                        placeholder(out);
                    } else {
                        out.add(t.text());
                    }
                }
                case SEMICOLON -> {
                    // 문장 끝의 ;는 pg_stat_statements 문장에 없다
                }
                case SYMBOL -> {
                    // ?::type → ?
                    if (t.isSymbol(":") && i + 2 < tokens.size() && tokens.get(i + 1).isSymbol(":")
                            && last(out).equals(PLACEHOLDER) && tokens.get(i + 2).type() == SqlToken.Type.WORD) {
                        i = typeEnd(tokens, i + 2);
                        continue;
                    }
                    out.add(t.text());
                }
                default -> out.add(t.text());
            }
        }
        return String.join(" ", out);
    }

    /**
     * start의 형 이름 첫 단어부터 형 이름이 끝나는 토큰의 위치. 스키마({@code pg_catalog.int4}), 이어지는 단어
     * ({@code double precision}, {@code character varying}), {@code with/without time zone}, 길이({@code (10,2)}),
     * 배열({@code []})까지 형 이름으로 본다
     */
    private static int typeEnd(List<SqlToken> tokens, int start) {
        int i = start;
        while (true) {
            SqlToken next = i + 1 < tokens.size() ? tokens.get(i + 1) : null;
            if (next == null) {
                return i;
            }
            if (next.type() == SqlToken.Type.WORD && TYPE_WORDS.contains(next.text())) {
                i++;
            } else if (next.isSymbol(".") && i + 2 < tokens.size() && tokens.get(i + 2).type() == SqlToken.Type.WORD) {
                i += 2;
            } else if ((isWord(tokens, i + 1, "with") || isWord(tokens, i + 1, "without"))
                    && isWord(tokens, i + 2, "time") && isWord(tokens, i + 3, "zone")) {
                i += 3;
            } else if (next.isSymbol("(") || next.isSymbol("[")) {
                int close = closing(tokens, i + 1);
                if (close < 0) {
                    return i;
                }
                i = close;
            } else {
                return i;
            }
        }
    }

    private static boolean isWord(List<SqlToken> tokens, int index, String word) {
        return index < tokens.size() && tokens.get(index).type() == SqlToken.Type.WORD && tokens.get(index).text().equals(word);
    }

    /** open의 ( 또는 [ 와 짝인 닫는 괄호 위치. 괄호 안에 숫자·쉼표만 있을 때만(형 길이·배열), 아니면 -1 */
    private static int closing(List<SqlToken> tokens, int open) {
        String close = tokens.get(open).isSymbol("(") ? ")" : "]";
        for (int j = open + 1; j < tokens.size(); j++) {
            SqlToken t = tokens.get(j);
            if (t.isSymbol(close)) {
                return j;
            }
            if (t.type() != SqlToken.Type.NUMBER && !t.isSymbol(",")) {
                return -1;
            }
        }
        return -1;
    }

    /** 자리표시를 넣으며 앞의 부호와 목록을 정리한다 */
    private static void placeholder(List<String> out) {
        // 부호: 앞이 기호(=, (, , 등)이거나 문장 처음이면 - 1은 상수 -1이다
        if (last(out).equals("-") || last(out).equals("+")) {
            String before = out.size() >= 2 ? out.get(out.size() - 2) : "";
            if (before.isEmpty() || isOperator(before)) {
                out.removeLast();
            }
        }
        // 목록: ( ? , ? 에서 , ? 를 더하지 않는다
        if (last(out).equals(",") && out.size() >= 3 && out.get(out.size() - 2).equals(PLACEHOLDER)
                && openedWithPlaceholders(out, out.size() - 2)) {
            out.removeLast();
            return;
        }
        out.add(PLACEHOLDER);
    }

    /** index의 ?부터 거꾸로 "? ," 반복 뒤에 ( 가 있는지 */
    private static boolean openedWithPlaceholders(List<String> out, int index) {
        int i = index;
        while (i >= 0 && out.get(i).equals(PLACEHOLDER)) {
            if (i >= 1 && out.get(i - 1).equals("(")) {
                return true;
            }
            if (i >= 2 && out.get(i - 1).equals(",")) {
                i -= 2;
            } else {
                return false;
            }
        }
        return false;
    }

    private static boolean isOperator(String token) {
        return !token.equals(")") && !token.equals(PLACEHOLDER) && !token.equals("]")
                && token.length() == 1 && !Character.isLetterOrDigit(token.charAt(0)) && token.charAt(0) != '_'
                && token.charAt(0) != '"';
    }

    private static String last(List<String> out) {
        return out.isEmpty() ? "" : out.getLast();
    }

    private static String hash(String text) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest, 0, 16);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
