package com.dbdbdeep.domain.targetdb.service;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * SQL 문장이 쓰는 테이블 이름과 명령(#159). pg_stat_statements 문장(상수는 {@code $n})을 쿼리 문장 목록에 넣을 때와
 * 이력 조회에서 점검 SQL의 테이블을 정할 때 쓴다.
 *
 * <p>파서가 아니라 토큰 규칙이다. EXPLAIN으로 테이블을 구하지 않는 이유: 읽기 전용 계정은 쓰기 문장의 EXPLAIN 권한이 없을 수 있고,
 * 락 원인으로 중요한 DDL({@code ALTER TABLE}, {@code CREATE INDEX})은 EXPLAIN할 수 없다.
 * <ul>
 *   <li>{@code FROM}·{@code JOIN}·{@code UPDATE}·{@code INTO}·{@code USING} 뒤, {@code ALTER/DROP/LOCK/TRUNCATE TABLE} 뒤,
 *   {@code CREATE INDEX … ON} 뒤, {@code VACUUM}·{@code ANALYZE}·{@code CLUSTER}·{@code COPY} 뒤의 이름</li>
 *   <li>{@code FROM a, b}처럼 쉼표로 이어진 목록. {@code FROM f(...)}(함수)와 {@code FROM (...)}(하위 쿼리)는 뺀다</li>
 *   <li>{@code WITH} 이름(CTE)은 뺀다</li>
 *   <li>이름은 소문자, 따옴표 식별자는 따옴표를 벗긴 그대로. {@code schema.table}은 그대로 두고, {@code db.schema.table}은 뒤 두 개</li>
 * </ul>
 * 남는 한계: {@code extract(year from col)}·{@code is distinct from col}의 {@code col}을 테이블로 볼 수 있다. 조회는 실제 테이블
 * 이름과 맞춰 보므로 대개 걸러진다.
 */
public final class SqlTables {

    /** 한 문장에서 뽑는 테이블 수 상한 */
    static final int LIMIT = 20;

    /** 이름 앞에 올 수 있는 수식어(건너뛴다) */
    private static final Set<String> MODIFIERS = Set.of("only", "lateral", "table", "if", "not", "exists", "concurrently",
            "verbose", "full", "freeze", "skip_locked");
    /** 뒤에 이름 목록이 오는 명령 */
    private static final Set<String> LIST_COMMANDS = Set.of("truncate", "vacuum", "analyze", "lock");
    /** 테이블 자리에 와도 이름이 아닌 단어 */
    private static final Set<String> NOT_NAMES = Set.of("select", "values", "where", "set", "on", "using", "as", "join",
            "inner", "left", "right", "full", "cross", "natural", "group", "order", "limit", "offset", "having", "window",
            "union", "except", "intersect", "returning", "default", "with", "nowait", "in", "share", "exclusive", "access",
            "row", "mode", "cascade", "restrict", "for", "into", "of", "stdin", "stdout");
    private static final Set<String> STATEMENTS = Set.of("select", "insert", "update", "delete", "merge");
    /** FROM 절을 끝내는 단어 */
    private static final Set<String> FROM_END = Set.of("where", "group", "having", "order", "limit", "offset", "window",
            "union", "except", "intersect", "returning", "for", "fetch", "conflict", "do", "set");

    private SqlTables() {
    }

    /** 테이블 이름 목록(나온 순서, 중복 없음). 토큰으로 나눌 수 없으면 빈 목록 */
    public static List<String> of(String sql) {
        if (sql == null || sql.isBlank()) {
            return List.of();
        }
        List<SqlToken> tokens;
        try {
            tokens = SqlTokenizer.tokenize(sql);
        } catch (RuntimeException e) {
            return List.of();
        }
        Set<String> ctes = ctes(tokens);
        boolean createIndex = createIndex(tokens);
        String command = command(tokens);
        Set<String> found = new LinkedHashSet<>();
        for (int i = 0; i < tokens.size() && found.size() < LIMIT; i++) {
            SqlToken t = tokens.get(i);
            if (t.type() != SqlToken.Type.WORD) {
                continue;
            }
            String w = t.text();
            boolean trigger = switch (w) {
                case "from" -> !(i > 0 && tokens.get(i - 1).isWord("distinct"));
                case "join", "into" -> true;
                // SELECT … FOR [NO KEY] UPDATE, ON CONFLICT … DO UPDATE는 잠금·충돌 절이다
                case "update" -> !(i > 0 && (tokens.get(i - 1).isWord("for") || tokens.get(i - 1).isWord("key")
                        || tokens.get(i - 1).isWord("do")));
                // DELETE … USING t, MERGE … USING t만. JOIN … USING (열)과 CREATE INDEX … USING btree는 아니다
                case "using" -> (command.equals("delete") || command.equals("merge"))
                        && !(i + 1 < tokens.size() && tokens.get(i + 1).isSymbol("("));
                case "table" -> i > 0 && (tokens.get(i - 1).isWord("alter") || tokens.get(i - 1).isWord("drop")
                        || tokens.get(i - 1).isWord("lock") || tokens.get(i - 1).isWord("truncate")
                        || tokens.get(i - 1).isWord("reindex"));
                case "on" -> createIndex;
                default -> i == 0 && (LIST_COMMANDS.contains(w) || w.equals("cluster") || w.equals("copy"));
            };
            if (!trigger) {
                continue;
            }
            boolean list = w.equals("from") || (i == 0 && LIST_COMMANDS.contains(w))
                    || (w.equals("table") && (tokens.get(i - 1).isWord("drop") || tokens.get(i - 1).isWord("truncate")
                    || tokens.get(i - 1).isWord("lock")));
            // INSERT INTO t (cols), CREATE INDEX ON t (cols), COPY t (cols)는 이름 뒤 괄호가 열 목록이다
            boolean parenIsColumns = !w.equals("from") && !w.equals("join") && !w.equals("using");
            // VACUUM (VERBOSE) t, ANALYZE (SKIP_LOCKED) t의 옵션 괄호
            int next = i == 0 && LIST_COMMANDS.contains(w) ? skipParens(tokens, i + 1) : i + 1;
            int after = readNames(tokens, next, list, parenIsColumns, ctes, found);
            if (w.equals("from")) {
                // FROM a JOIN b ON …, c 처럼 JOIN 조건 뒤에 쉼표로 이어진 항목도 읽는다. JOIN 뒤 이름은 순서대로 먼저 넣는다
                for (int j = after; j < tokens.size(); j++) {
                    if (tokens.get(j).isWord("join")) {
                        readNames(tokens, j + 1, false, false, ctes, found);
                    }
                }
                for (int comma : fromCommas(tokens, i)) {
                    readNames(tokens, comma + 1, true, false, ctes, found);
                }
            }
            i = after - 1;
        }
        if (command.isEmpty()) {
            return List.of();
        }
        return List.copyOf(found);
    }

    /** 문장의 명령(첫 단어, WITH면 본문 명령, 소문자, 20자까지). 모르면 빈 문자열 */
    public static String command(String sql) {
        if (sql == null || sql.isBlank()) {
            return "";
        }
        try {
            return command(SqlTokenizer.tokenize(sql));
        } catch (RuntimeException e) {
            return "";
        }
    }

    private static String command(List<SqlToken> tokens) {
        int i = 0;
        while (i < tokens.size() && tokens.get(i).isSymbol("(")) {
            i++;
        }
        if (i >= tokens.size() || tokens.get(i).type() != SqlToken.Type.WORD) {
            return "";
        }
        String first = tokens.get(i).text();
        if (!first.equals("with")) {
            return first.length() > 20 ? first.substring(0, 20) : first;
        }
        int depth = 0;
        for (int j = i + 1; j < tokens.size(); j++) {
            SqlToken t = tokens.get(j);
            if (t.isSymbol("(")) {
                depth++;
            } else if (t.isSymbol(")")) {
                depth--;
            } else if (depth == 0 && t.type() == SqlToken.Type.WORD && STATEMENTS.contains(t.text())) {
                return t.text();
            }
        }
        return "with";
    }

    /**
     * start부터 이름(쉼표 목록이면 여러 개)을 읽어 found에 넣고 다음에 볼 위치를 돌려준다.
     * list면 "이름 [as] [별칭] ," 반복을 읽는다
     */
    private static int readNames(List<SqlToken> tokens, int start, boolean list, boolean parenIsColumns,
                                 Set<String> ctes, Set<String> found) {
        int i = start;
        while (true) {
            while (i < tokens.size() && tokens.get(i).type() == SqlToken.Type.WORD && MODIFIERS.contains(tokens.get(i).text())) {
                i++;
            }
            if (i >= tokens.size() || !isName(tokens.get(i))) {
                return i;
            }
            List<String> parts = new ArrayList<>();
            parts.add(name(tokens.get(i)));
            i++;
            while (i + 1 < tokens.size() && tokens.get(i).isSymbol(".") && isName(tokens.get(i + 1))) {
                parts.add(name(tokens.get(i + 1)));
                i += 2;
            }
            boolean function = i < tokens.size() && tokens.get(i).isSymbol("(") && !parenIsColumns;
            if (!function) {
                String table = parts.size() >= 2
                        ? parts.get(parts.size() - 2) + "." + parts.getLast() : parts.getFirst();
                if (!(parts.size() == 1 && ctes.contains(table))) {
                    found.add(table);
                }
            }
            if (!list) {
                return i;
            }
            // 별칭과 그 열 목록 건너뛰기: t as x, t x, t x(a, b)
            if (i < tokens.size() && tokens.get(i).isWord("as")) {
                i++;
            }
            if (i < tokens.size() && isName(tokens.get(i))) {
                i++;
            }
            if (function || (i < tokens.size() && tokens.get(i).isSymbol("("))) {
                i = skipParens(tokens, i);
            }
            if (i < tokens.size() && tokens.get(i).isSymbol(",")) {
                i++;
                continue;
            }
            return i;
        }
    }

    /** FROM 절이 끝나기 전까지(같은 괄호 깊이의 WHERE 등이나 닫는 괄호) 같은 깊이에 있는 쉼표 위치 */
    private static List<Integer> fromCommas(List<SqlToken> tokens, int from) {
        List<Integer> commas = new ArrayList<>();
        int depth = 0;
        for (int j = from + 1; j < tokens.size(); j++) {
            SqlToken t = tokens.get(j);
            if (t.isSymbol("(")) {
                depth++;
            } else if (t.isSymbol(")")) {
                if (depth == 0) {
                    break;
                }
                depth--;
            } else if (depth == 0 && (t.type() == SqlToken.Type.SEMICOLON
                    || (t.type() == SqlToken.Type.WORD && FROM_END.contains(t.text())))) {
                break;
            } else if (depth == 0 && t.isSymbol(",")) {
                commas.add(j);
            }
        }
        return commas;
    }

    /** i가 ( 이면 짝인 ) 다음 위치, 아니면 i */
    private static int skipParens(List<SqlToken> tokens, int i) {
        if (i >= tokens.size() || !tokens.get(i).isSymbol("(")) {
            return i;
        }
        int depth = 0;
        for (int j = i; j < tokens.size(); j++) {
            if (tokens.get(j).isSymbol("(")) {
                depth++;
            } else if (tokens.get(j).isSymbol(")")) {
                depth--;
                if (depth == 0) {
                    return j + 1;
                }
            }
        }
        return tokens.size();
    }

    private static boolean isName(SqlToken t) {
        return t.type() == SqlToken.Type.QUOTED_IDENTIFIER
                || (t.type() == SqlToken.Type.WORD && !NOT_NAMES.contains(t.text()));
    }

    private static String name(SqlToken t) {
        if (t.type() == SqlToken.Type.QUOTED_IDENTIFIER) {
            String text = t.text();
            return text.substring(1, text.length() - 1).replace("\"\"", "\"");
        }
        return t.text().toLowerCase(Locale.ROOT);
    }

    /** WITH [RECURSIVE] 이름 [(열)] AS [NOT] [MATERIALIZED] ( … ) [, …] 의 이름들 */
    private static Set<String> ctes(List<SqlToken> tokens) {
        Set<String> names = new HashSet<>();
        for (int k = 0; k < tokens.size(); k++) {
            if (!tokens.get(k).isWord("with")) {
                continue;
            }
            int j = k + 1;
            if (j < tokens.size() && tokens.get(j).isWord("recursive")) {
                j++;
            }
            while (j < tokens.size() && isName(tokens.get(j))) {
                String name = name(tokens.get(j));
                j = skipParens(tokens, j + 1);
                if (j >= tokens.size() || !tokens.get(j).isWord("as")) {
                    break;
                }
                j++;
                while (j < tokens.size() && (tokens.get(j).isWord("not") || tokens.get(j).isWord("materialized"))) {
                    j++;
                }
                if (j >= tokens.size() || !tokens.get(j).isSymbol("(")) {
                    break;
                }
                names.add(name);
                j = skipParens(tokens, j);
                if (j < tokens.size() && tokens.get(j).isSymbol(",")) {
                    j++;
                } else {
                    break;
                }
            }
        }
        return names;
    }

    private static boolean createIndex(List<SqlToken> tokens) {
        if (tokens.isEmpty() || !tokens.getFirst().isWord("create")) {
            return false;
        }
        for (int i = 1; i < Math.min(tokens.size(), 4); i++) {
            if (tokens.get(i).isWord("index")) {
                return true;
            }
        }
        return false;
    }
}
