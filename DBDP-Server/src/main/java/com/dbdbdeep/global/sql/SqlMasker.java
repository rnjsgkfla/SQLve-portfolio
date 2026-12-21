package com.dbdbdeep.global.sql;

import java.util.Locale;
import java.util.Map;
import java.util.Set;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * 응답에 나가는 SQL·조건식·문장의 상수를 가린다(#69). 저장은 원문 그대로 두고 응답을 만들 때만 쓴다.
 *
 * <p>정규식 대신 PostgreSQL 어휘 규칙(SqlTokenizer와 같은 규칙)으로 한 글자씩 읽는다. 그래서 {@code like'a%'}처럼
 * 따옴표 앞에 글자가 붙거나, 주석·{@code $$…$$}·{@code E'…\'…'}·{@code N'…'}·{@code 1e5}·{@code 0xFF}가 있어도 짝이 어긋나지 않는다.
 *
 * <ul>
 *   <li>{@link #sql}: SQL·조건식. 문자열 → {@code '?'}, 숫자 → {@code ?}, 주석은 지운다. {@code $1}·이름(t1)·"따옴표 식별자"는 그대로</li>
 *   <li>{@link #literals}: 설명 문장. 작은따옴표 문자열만 가린다(문장의 "6.8초" 같은 숫자는 둔다). 큰따옴표는 일반 글자로 보고 안쪽도 가린다</li>
 *   <li>{@link #message}: 오류·단계 메시지. 작은따옴표, 큰따옴표, 괄호 안을 가린다(PostgreSQL 오류는 값을 "…"로,
 *       제약 위반의 값을 Key (email)=(…)·Failing row contains (…)로 인용한다). 단 column "c_birht"처럼 이름을 가리키는 말 뒤의
 *       식별자, 키 열 이름(Key (email)=), 함수 인자 타입(f(integer))은 남긴다. 여러 줄이면 첫 줄과 DETAIL·HINT·CONTEXT·
 *       Position 줄은 이 규칙, LINE n:·QUERY: 뒤의 SQL과 그 밖의 줄은 {@link #sql} 규칙이다(#77 후속, DBDP-Agent#43과 같은 규칙).
 *       값 안의 줄바꿈과 닫는 괄호는 값의 끝으로 보지 않는다</li>
 *   <li>{@link #json}: JSON 전체. 바인딩 값은 숨기고, SQL·조건식은 {@link #sql}, 나머지 문장은 {@link #literals}</li>
 * </ul>
 */
public final class SqlMasker {

    /** 이 이름과 같은 키는 SQL·조건식(소문자, 글자만 남긴 키 이름) */
    private static final Set<String> SQL_KEYS = Set.of("sql", "query", "statement", "expression", "predicate",
            "condition", "conditions", "filter", "output", "sortkey", "groupkey", "presortedkey", "hashkey",
            "cachekey", "orderby", "groupby", "querytext");
    /** Containers that carry actual bind values, including Monitoring samples and plan bindings. */
    private static final Set<String> BINDING_KEYS = Set.of("parameters", "originalparameters",
            "sampleparams", "paramsused", "values");
    /** 이것으로 끝나는 키도 SQL·조건식. 예: original_sql, apply_sql, Index Cond, Join Filter */
    private static final String[] SQL_KEY_SUFFIXES = {"sql", "cond", "filter", "conditions"};

    private enum Mode { SQL, LITERALS, MESSAGE }

    /** 식별자 모양: c_birht, store_sales, c.c_birth_year */
    private static final java.util.regex.Pattern IDENTIFIER =
            java.util.regex.Pattern.compile("[A-Za-z_][A-Za-z0-9_$]*(\\.[A-Za-z_][A-Za-z0-9_$]*)*");
    /** 오류 메시지에서 바로 뒤에 이름이 오는 말(column "x", relation "x", the column "a.b" …) */
    private static final java.util.regex.Pattern OBJECT_WORD = java.util.regex.Pattern.compile(
            "(?i)\\b(column|columns|relation|table|schema|function|type|index|constraint|view|sequence|database|role|"
                    + "operator|reference|entry for table|alias|cursor|trigger|extension)\\s*$");

    /** 괄호 안이 이름 목록인지: email / tenant_id, email / integer, character varying */
    private static final java.util.regex.Pattern NAME_LIST = java.util.regex.Pattern.compile(
            "\\s*[A-Za-z_][A-Za-z0-9_$.]*(\\s+[A-Za-z_][A-Za-z0-9_$.]*)*(\\s*,\\s*[A-Za-z_][A-Za-z0-9_$.]*(\\s+[A-Za-z_][A-Za-z0-9_$.]*)*)*\\s*");
    /**
     * 여러 줄 메시지에서 메시지 규칙을 쓰는 줄. 대소문자를 구분해 psql 형식(DETAIL:)과 JDBC 형식(Detail:, Position:,
     * Location:, Server SQLState:)만 받는다. 이어진 SQL 줄이 where: 처럼 시작해도 메시지로 보지 않게 하기 위해서다.
     * DBDP-Agent query_check/core/privacy.py _MESSAGE_LINE과 같은 목록이다.
     */
    private static final java.util.regex.Pattern MESSAGE_LINE = java.util.regex.Pattern.compile(
            "(DETAIL|HINT|CONTEXT|WHERE|ERROR|WARNING|NOTICE|Detail|Hint|Where|Position|Location|Server SQLState):\\s+");
    /** 여러 줄 메시지에서 SQL을 인용하는 줄(psql: LINE 1:, QUERY:, STATEMENT:) */
    private static final java.util.regex.Pattern SQL_LINE = java.util.regex.Pattern.compile("(LINE \\d+|QUERY|STATEMENT):\\s+");

    private SqlMasker() {
    }

    /** SQL·조건식의 상수와 주석을 가린다. null이면 null */
    public static String sql(String text) {
        return text == null ? null : new Scanner(text, Mode.SQL).run();
    }

    /** 작은따옴표 문자열만 가린다. null이면 null */
    public static String literals(String text) {
        return text == null ? null : new Scanner(text, Mode.LITERALS).run();
    }

    /**
     * 오류·단계 메시지: 작은따옴표·큰따옴표·괄호 안을 가린다. null이면 null.
     *
     * <p>여러 줄이면 접두어(DETAIL:, LINE 1: …)가 붙은 줄과 그 뒤의 접두어 없는 줄을 한 덩어리로 읽는다. 값에 줄바꿈이
     * 들어 있으면 PostgreSQL은 그대로 인용하므로("a↵b"), 줄로 먼저 자르면 여는 따옴표와 닫는 따옴표가 갈라져 값이 남는다(#83 리뷰).
     */
    public static String message(String text) {
        if (text == null) {
            return null;
        }
        String[] lines = text.split("\n", -1);
        StringBuilder out = new StringBuilder(text.length());
        int i = 0;
        while (i < lines.length) {
            int j = i + 1;
            while (j < lines.length && !prefixed(lines[j])) {
                j++;
            }
            String block = String.join("\n", java.util.Arrays.copyOfRange(lines, i, j));
            if (i > 0) {
                out.append('\n');
            }
            out.append(i == 0 ? messageBlock(block) : prefixedBlock(block));
            i = j;
        }
        return out.toString();
    }

    private static boolean prefixed(String line) {
        String body = line.stripLeading();
        return MESSAGE_LINE.matcher(body).lookingAt() || SQL_LINE.matcher(body).lookingAt();
    }

    /** 접두어로 시작하는 덩어리: 메시지 줄이면 메시지 규칙, SQL 인용 줄이면 SQL 규칙 */
    private static String prefixedBlock(String block) {
        int b = 0;
        while (b < block.length() && Character.isWhitespace(block.charAt(b))) {
            b++;
        }
        String body = block.substring(b);
        java.util.regex.Matcher m = MESSAGE_LINE.matcher(body);
        if (m.lookingAt()) {
            return block.substring(0, b) + m.group() + messageBlock(body.substring(m.end()));
        }
        java.util.regex.Matcher q = SQL_LINE.matcher(body);
        q.lookingAt();
        return block.substring(0, b) + q.group() + sql(body.substring(q.end()));
    }

    /**
     * 메시지 규칙으로 읽다가 값 밖에서 줄이 바뀌면 멈추고, 나머지 이어진 줄(데드락 DETAIL의 Process 4248: UPDATE …,
     * 캐럿 줄 등)은 SQL 규칙으로 가린다. 값 안의 줄바꿈에서는 멈추지 않는다. 값이 줄을 넘어 끝났으면 그 뒤도 이어진
     * 줄이라 SQL 규칙으로 가린다(값이 끝난 곳이 SQL 줄 한가운데일 수 있어서, #83 리뷰)
     */
    private static String messageBlock(String block) {
        Scanner scanner = new Scanner(block, Mode.MESSAGE);
        String head = scanner.run();
        int stop = scanner.pos;
        if (stop >= block.length()) {
            return head;
        }
        return block.charAt(stop) == '\n' ? head + "\n" + sql(block.substring(stop + 1)) : head + sql(block.substring(stop));
    }

    /** JSON을 복사해 문자열 값을 가린다. 원본은 바꾸지 않는다. null이면 null */
    public static JsonNode json(JsonNode node) {
        if (node == null) {
            return null;
        }
        JsonNode copy = node.deepCopy();
        mask(copy, false);
        return copy;
    }

    /** 키 이름이 SQL·조건식을 담는지. sqlState·seconds 같은 키는 아니다 */
    static boolean sqlKey(String key) {
        return sqlField(normalizedKey(key));
    }

    private static String normalizedKey(String key) {
        return key.toLowerCase(Locale.ROOT).replaceAll("[^a-z]", "");
    }

    private static boolean sqlField(String k) {
        if (SQL_KEYS.contains(k)) {
            return true;
        }
        for (String suffix : SQL_KEY_SUFFIXES) {
            if (k.endsWith(suffix)) {
                return true;
            }
        }
        return false;
    }

    private static void mask(JsonNode node, boolean sql) {
        if (node instanceof ObjectNode object) {
            for (Map.Entry<String, JsonNode> e : object.properties()) {
                String key = normalizedKey(e.getKey());
                JsonNode v = e.getValue();
                if (BINDING_KEYS.contains(key) && !v.isNull() && !((v.isObject() || v.isArray()) && v.isEmpty())) {
                    object.put(e.getKey(), "?");
                    continue;
                }
                boolean childSql = sqlField(key);
                if (v.isString()) {
                    object.put(e.getKey(), childSql ? sql(v.asString()) : literals(v.asString()));
                } else {
                    mask(v, childSql);
                }
            }
        } else if (node instanceof ArrayNode array) {
            for (int i = 0; i < array.size(); i++) {
                JsonNode v = array.get(i);
                if (v.isString()) {
                    array.set(i, array.stringNode(sql ? sql(v.asString()) : literals(v.asString())));
                } else {
                    mask(v, sql);
                }
            }
        }
    }

    /** 한 번 쓰고 버리는 어휘 스캐너 */
    private static final class Scanner {

        private final String s;
        private final Mode mode;
        private final StringBuilder out;
        private int pos;

        Scanner(String s, Mode mode) {
            this.s = s;
            this.mode = mode;
            this.out = new StringBuilder(s.length());
        }

        String run() {
            while (pos < s.length()) {
                char c = s.charAt(pos);
                if (mode == Mode.MESSAGE && c == '\n') {
                    // 값 밖의 줄바꿈. 이어진 줄은 messageBlock()이 SQL 규칙으로 가린다
                    break;
                }
                int before = pos;
                if (mode == Mode.SQL && c == '-' && peek(1) == '-') {
                    lineComment();
                } else if (mode == Mode.SQL && c == '/' && peek(1) == '*') {
                    blockComment();
                } else if (c == '\'' && mode == Mode.LITERALS && pos > 0 && Character.isLetter(s.charAt(pos - 1))
                        && Character.isLetter(peek(1))) {
                    // 문장에서 글자 사이 아포스트로피(Kim's, doesn't)는 문자열이 아니다. 문자열로 보면 다음 따옴표와 짝이
                    // 맞아 그 뒤의 진짜 값('Seoul')이 남는다(#73 리뷰)
                    out.append(c);
                    pos++;
                } else if (c == '\'') {
                    string(false, pos);
                } else if (c == '(' && mode == Mode.MESSAGE) {
                    parenthesized();
                } else if (c == '"' && mode != Mode.LITERALS) {
                    // 문장에서는 큰따옴표가 인용 부호일 뿐이라 일반 글자로 두고 안쪽도 계속 읽는다(#71 리뷰)
                    doubleQuoted();
                } else if (mode == Mode.SQL && c == '$') {
                    dollar();
                } else if (isWordStart(c)) {
                    word();
                } else if (mode == Mode.SQL && (Character.isDigit(c) || (c == '.' && Character.isDigit(peek(1))))) {
                    number();
                } else {
                    out.append(c);
                    pos++;
                }
                if (mode == Mode.MESSAGE && pos > before && s.lastIndexOf('\n', pos - 1) >= before) {
                    // 방금 가린 값이 줄을 넘어 끝났다. 남은 글자는 이어진 줄이라 messageBlock()이 SQL 규칙으로 가린다
                    break;
                }
            }
            return out.toString();
        }

        private char peek(int offset) {
            int i = pos + offset;
            return i < s.length() ? s.charAt(i) : '\0';
        }

        /** -- 주석은 줄 끝까지 지우고 줄바꿈은 남긴다 */
        private void lineComment() {
            while (pos < s.length() && s.charAt(pos) != '\n') {
                pos++;
            }
        }

        /** 중첩될 수 있는 블록 주석을 공백 하나로. 닫히지 않으면 끝까지 지운다 */
        private void blockComment() {
            int depth = 0;
            while (pos < s.length()) {
                if (s.charAt(pos) == '/' && peek(1) == '*') {
                    depth++;
                    pos += 2;
                } else if (s.charAt(pos) == '*' && peek(1) == '/') {
                    depth--;
                    pos += 2;
                    if (depth == 0) {
                        break;
                    }
                } else {
                    pos++;
                }
            }
            out.append(' ');
        }

        /**
         * 'abc'(''는 따옴표 하나). escape면 E'…'의 백슬래시 이스케이프도 따른다. start는 접두사(E, N, U&)를 포함한 시작 위치.
         * 닫히지 않으면 SQL은 끝까지 가리고, 문장은 따옴표 하나로 보고 그대로 둔다(it's 같은 아포스트로피).
         */
        private void string(boolean escape, int start) {
            int i = pos + 1;
            while (i < s.length()) {
                char c = s.charAt(i);
                if (escape && c == '\\') {
                    i += 2;
                } else if (c == '\'') {
                    if (i + 1 < s.length() && s.charAt(i + 1) == '\'') {
                        i += 2;
                    } else {
                        out.append("'?'");
                        pos = i + 1;
                        return;
                    }
                } else {
                    i++;
                }
            }
            if (mode == Mode.SQL) {
                out.append("'?'");
                pos = s.length();
            } else {
                out.append(s, start, pos + 1);
                pos++;
            }
        }

        /** "…": SQL에서는 식별자라 그대로, 메시지에서는 값일 수 있어 가린다 */
        private void doubleQuoted() {
            int close = pos + 1;
            while (close < s.length()) {
                if (s.charAt(close) == '"') {
                    if (close + 1 < s.length() && s.charAt(close + 1) == '"') {
                        close += 2;
                        continue;
                    }
                    break;
                }
                close++;
            }
            if (close >= s.length()) {
                if (mode == Mode.MESSAGE) {
                    // 잘린 메시지의 값. 닫는 따옴표가 없으니 끝까지 값으로 보고 가린다(#83 리뷰)
                    out.append("\"?");
                    pos = s.length();
                    return;
                }
                out.append('"');
                pos++;
                return;
            }
            if (mode == Mode.MESSAGE && !namedObject(s.substring(pos + 1, close))) {
                out.append("\"?\"");
            } else {
                out.append(s, pos, close + 1);
            }
            pos = close + 1;
        }

        /**
         * 오류 메시지의 "…"가 값이 아니라 객체 이름인지. PostgreSQL은 값(invalid input syntax …: "abc")과 이름
         * (column "c_birht" does not exist)을 같은 큰따옴표로 인용한다. 바로 앞이 이름을 가리키는 말이고 안쪽이 식별자
         * 모양일 때만 이름으로 보고 남긴다. 그 밖에는 값일 수 있어 가린다(모르는 형식도 가림).
         */
        private boolean namedObject(String inner) {
            if (!IDENTIFIER.matcher(inner).matches()) {
                return false;
            }
            int from = Math.max(0, out.length() - 40);
            return OBJECT_WORD.matcher(out.substring(from)).find();
        }

        /**
         * 메시지의 (…)는 값일 수 있어 가린다(Failing row contains (31337, kim)). 이름만 든 두 경우만 남긴다:
         * 제약 위반의 키 열(Key (email)=(…)의 앞 괄호)과 함수 인자 타입(f(integer)).
         *
         * <p>값 괄호는 짝 맞추기로 끝을 정하지 않는다. PostgreSQL은 값 안의 괄호를 그대로 넣으므로
         * (Failing row contains (alpha)beta, demo@example.com), 첫 )에서 끝내면 뒤의 값이 남는다(#83 리뷰). 그래서 이 메시지 덩어리의
         * 마지막 )까지 가린다. 경계가 애매하면 더 넓게 가리는 쪽이다. 닫는 )가 없으면(잘린 메시지) 끝까지 가린다.
         */
        private void parenthesized() {
            int depth = 0;
            int close = -1;
            for (int i = pos; i < s.length(); i++) {
                char c = s.charAt(i);
                if (c == '(') {
                    depth++;
                } else if (c == ')' && --depth == 0) {
                    close = i;
                    break;
                }
            }
            if (close >= 0 && NAME_LIST.matcher(s.substring(pos + 1, close)).matches()) {
                boolean keyColumns = s.startsWith("=(", close + 1) && out.toString().stripTrailing().endsWith("Key");
                boolean argumentTypes = pos > 0 && (Character.isLetterOrDigit(s.charAt(pos - 1)) || s.charAt(pos - 1) == '_');
                if (keyColumns || argumentTypes) {
                    out.append(s, pos, close + 1);
                    pos = close + 1;
                    return;
                }
            }
            int last = s.lastIndexOf(')');
            if (last < pos) {
                out.append("(?");
                pos = s.length();
                return;
            }
            out.append("(?)");
            pos = last + 1;
        }

        /** $1은 그대로, $$…$$·$tag$…$tag$는 문자열이라 가린다 */
        private void dollar() {
            if (Character.isDigit(peek(1))) {
                int i = pos + 1;
                while (i < s.length() && Character.isDigit(s.charAt(i))) {
                    i++;
                }
                out.append(s, pos, i);
                pos = i;
                return;
            }
            int tagEnd = pos + 1;
            if (tagEnd < s.length() && isTagChar(s.charAt(tagEnd), false)) {
                while (tagEnd < s.length() && isTagChar(s.charAt(tagEnd), true)) {
                    tagEnd++;
                }
            }
            if (tagEnd < s.length() && s.charAt(tagEnd) == '$') {
                String tag = s.substring(pos, tagEnd + 1);
                int close = s.indexOf(tag, tagEnd + 1);
                out.append("'?'");
                pos = close < 0 ? s.length() : close + tag.length();
                return;
            }
            out.append('$');
            pos++;
        }

        /** 단어. 한 글자 접두사(E B X N)나 U&가 붙은 문자열이면 문자열로 읽는다(like'a%'의 like는 단어) */
        private void word() {
            int start = pos;
            char first = s.charAt(pos);
            if (mode == Mode.SQL || mode == Mode.LITERALS) {
                if (peek(1) == '\'' && "eEbBxXnN".indexOf(first) >= 0) {
                    pos++;
                    string(first == 'e' || first == 'E', start);
                    return;
                }
                if ((first == 'u' || first == 'U') && peek(1) == '&' && peek(2) == '\'') {
                    pos += 2;
                    string(false, start);
                    return;
                }
            }
            while (pos < s.length() && (Character.isLetterOrDigit(s.charAt(pos)) || s.charAt(pos) == '_'
                    || s.charAt(pos) == '$')) {
                pos++;
            }
            out.append(s, start, pos);
        }

        /** 숫자 리터럴(1, 1.5, .5, 1e5, 100_000, 0xFF)을 ?로 */
        private void number() {
            while (pos < s.length() && (Character.isLetterOrDigit(s.charAt(pos)) || s.charAt(pos) == '.'
                    || s.charAt(pos) == '_')) {
                pos++;
            }
            out.append('?');
        }

        private static boolean isWordStart(char c) {
            return Character.isLetter(c) || c == '_';
        }

        /**
         * 달러 인용 태그 글자. PostgreSQL scan.l의 dolq_start [A-Za-z\\200-\\377_], dolq_cont [A-Za-z\\200-\\377_0-9]와 같게
         * ASCII가 아닌 글자는 모두 받는다($태그$, $💳$, 결합 문자). 숫자는 첫 글자가 아닐 때만($1은 파라미터)
         */
        private static boolean isTagChar(char c, boolean notFirst) {
            return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_' || c >= 0x80
                    || (notFirst && c >= '0' && c <= '9');
        }
    }
}
