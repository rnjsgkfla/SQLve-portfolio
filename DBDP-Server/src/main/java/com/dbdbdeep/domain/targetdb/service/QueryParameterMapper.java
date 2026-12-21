package com.dbdbdeep.domain.targetdb.service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * $n 문장의 자리표시마다 비교하는 열을 찾는다(#199). 추천 값·형을 고르는 데 쓴다.
 *
 * <ul>
 *   <li>{@code 열 연산자 $n}(=, <, >, <=, >=, <>, like, ilike), {@code 열 [not] in ($n, …)}, {@code 열 between $n and $m}</li>
 *   <li>{@code limit $n}, {@code offset $n}은 열 없이 종류만</li>
 *   <li>함수·식으로 감싼 열, {@code $n = 열}, 서브쿼리 결과와 비교 등은 열을 모른다(column null)</li>
 * </ul>
 * 열의 테이블은 별칭(o.customer_id → orders)으로 찾고, 한정자가 없으면 문장의 테이블이 하나일 때만 정한다.
 * 같은 번호가 여러 번 나오면 처음 것만 쓴다. 읽지 못하는 문장은 빈 목록이다.
 */
public final class QueryParameterMapper {

    /** 자리 하나. kind: COLUMN · LIMIT · OFFSET · UNKNOWN */
    public record Parameter(int index, String kind, String table, String column) {
    }

    private static final Set<String> COMPARE_WORDS = Set.of("like", "ilike");
    private static final Set<String> NOT_ALIAS = Set.of("where", "join", "inner", "left", "right", "full", "cross",
            "natural", "on", "using", "group", "order", "limit", "offset", "having", "set", "values", "returning",
            "union", "intersect", "except", "for", "fetch", "window", "lateral", "tablesample");

    private QueryParameterMapper() {
    }

    public static List<Parameter> map(String sql) {
        List<SqlToken> tokens;
        try {
            tokens = SqlTokenizer.tokenize(sql);
        } catch (RuntimeException e) {
            return List.of();
        }
        Map<String, String> aliases = aliases(tokens);
        List<String> tables = new ArrayList<>(new java.util.LinkedHashSet<>(aliases.values()));
        Map<Integer, Parameter> found = new TreeMap<>();
        for (int i = 0; i < tokens.size(); i++) {
            SqlToken t = tokens.get(i);
            if (t.type() != SqlToken.Type.POSITIONAL_PARAMETER) {
                continue;
            }
            int index;
            try {
                index = Integer.parseInt(t.text().substring(1));
            } catch (NumberFormatException e) {
                continue;
            }
            if (!found.containsKey(index)) {
                found.put(index, parameter(tokens, i, index, aliases, tables));
            }
        }
        return new ArrayList<>(found.values());
    }

    private static Parameter parameter(List<SqlToken> tokens, int at, int index, Map<String, String> aliases,
                                       List<String> tables) {
        SqlToken prev = at > 0 ? tokens.get(at - 1) : null;
        if (prev != null && prev.isWord("limit")) {
            return new Parameter(index, "LIMIT", null, null);
        }
        if (prev != null && prev.isWord("offset")) {
            return new Parameter(index, "OFFSET", null, null);
        }
        int columnEnd = columnBefore(tokens, at);
        if (columnEnd < 0) {
            return new Parameter(index, "UNKNOWN", null, null);
        }
        SqlToken column = tokens.get(columnEnd);
        String table = null;
        if (columnEnd >= 2 && tokens.get(columnEnd - 1).isSymbol(".") && identifier(tokens.get(columnEnd - 2))) {
            String qualifier = tokens.get(columnEnd - 2).text();
            table = aliases.getOrDefault(qualifier, null);
        } else if (tables.size() == 1) {
            table = tables.getFirst();
        }
        return new Parameter(index, "COLUMN", table, column.text());
    }

    /** 자리 바로 앞 비교의 열 토큰 위치. 못 찾으면 -1 */
    private static int columnBefore(List<SqlToken> tokens, int at) {
        int j = at - 1;
        // in ($1, $2, …): 목록 안에서 앞으로 간다
        while (j >= 0 && (tokens.get(j).isSymbol(",") || tokens.get(j).type() == SqlToken.Type.POSITIONAL_PARAMETER)) {
            j--;
        }
        if (j >= 0 && tokens.get(j).isSymbol("(")) {
            if (j >= 1 && tokens.get(j - 1).isWord("in")) {
                j -= 2;
                if (j >= 0 && tokens.get(j).isWord("not")) {
                    j--;
                }
                return columnAt(tokens, j);
            }
            return -1;
        }
        // between $1 and $2: 두 번째 자리는 and 앞 자리를 거쳐 between으로
        if (j >= 0 && tokens.get(j).isWord("and") && j >= 2
                && tokens.get(j - 1).type() == SqlToken.Type.POSITIONAL_PARAMETER && tokens.get(j - 2).isWord("between")) {
            int k = j - 3;
            if (k >= 0 && tokens.get(k).isWord("not")) {
                k--;
            }
            return columnAt(tokens, k);
        }
        if (j >= 0 && tokens.get(j).isWord("between")) {
            j--;
            if (j >= 0 && tokens.get(j).isWord("not")) {
                j--;
            }
            return columnAt(tokens, j);
        }
        if (j >= 0 && tokens.get(j).type() == SqlToken.Type.WORD && COMPARE_WORDS.contains(tokens.get(j).text())) {
            j--;
            if (j >= 0 && tokens.get(j).isWord("not")) {
                j--;
            }
            return columnAt(tokens, j);
        }
        // =, <, >, <=, >=, <>, != (기호는 한 글자씩)
        int symbols = 0;
        while (j >= 0 && tokens.get(j).type() == SqlToken.Type.SYMBOL
                && "=<>!".contains(tokens.get(j).text()) && symbols < 2) {
            j--;
            symbols++;
        }
        return symbols == 0 ? -1 : columnAt(tokens, j);
    }

    /** j가 열 이름이면 j, 함수 결과·식이면 -1 */
    private static int columnAt(List<SqlToken> tokens, int j) {
        if (j < 0 || !identifier(tokens.get(j))) {
            return -1;
        }
        String word = tokens.get(j).text();
        if (Set.of("and", "or", "not", "where", "on", "null", "true", "false").contains(word)) {
            return -1;
        }
        return j;
    }

    /** 별칭(없으면 테이블 이름) → schema.table 또는 table */
    static Map<String, String> aliases(List<SqlToken> tokens) {
        Map<String, String> aliases = new LinkedHashMap<>();
        for (int i = 0; i < tokens.size(); i++) {
            SqlToken t = tokens.get(i);
            boolean starts = t.isWord("from") || t.isWord("join") || t.isWord("update") || t.isWord("into");
            if (!starts) {
                continue;
            }
            int j = i + 1;
            while (true) {
                while (j < tokens.size() && (tokens.get(j).isWord("only") || tokens.get(j).isWord("lateral"))) {
                    j++;
                }
                if (j >= tokens.size() || !identifier(tokens.get(j))) {
                    break;
                }
                String name = tokens.get(j).text();
                j++;
                while (j + 1 < tokens.size() && tokens.get(j).isSymbol(".") && identifier(tokens.get(j + 1))) {
                    name = name + "." + tokens.get(j + 1).text();
                    j += 2;
                }
                if (j < tokens.size() && tokens.get(j).isSymbol("(")) {
                    break; // 함수 호출
                }
                String alias = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1) : name;
                if (j < tokens.size() && tokens.get(j).isWord("as")) {
                    j++;
                }
                if (j < tokens.size() && identifier(tokens.get(j)) && !NOT_ALIAS.contains(tokens.get(j).text())) {
                    alias = tokens.get(j).text();
                    j++;
                }
                aliases.put(alias, name);
                aliases.putIfAbsent(name.contains(".") ? name.substring(name.lastIndexOf('.') + 1) : name, name);
                // from a, b: 쉼표로 이어지는 테이블
                if (t.isWord("from") && j < tokens.size() && tokens.get(j).isSymbol(",")) {
                    j++;
                    continue;
                }
                break;
            }
        }
        return aliases;
    }

    private static boolean identifier(SqlToken t) {
        return t.type() == SqlToken.Type.WORD || t.type() == SqlToken.Type.QUOTED_IDENTIFIER;
    }
}
