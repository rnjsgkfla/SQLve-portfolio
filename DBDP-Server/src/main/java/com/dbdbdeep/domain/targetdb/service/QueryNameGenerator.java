package com.dbdbdeep.domain.targetdb.service;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * SQL 모양으로 JPA식 쿼리 이름을 짓는다(#196). 예: {@code select * from orders where customer_id = $1 order by created_at desc}
 * → {@code findOrdersByCustomerIdOrderByCreatedAtDesc}.
 *
 * <p>규칙만 쓴다(LLM 없음). 같은 문장은 늘 같은 이름이 나온다. 이름은 조건 모양만 담아 서로 다른 문장이 같은 이름이 될 수 있어,
 * {@link #candidates}는 기본 이름 뒤에 구분 정보(조인 대상, 고르는 열)를 덧붙인 이름을 함께 준다. 그래도 겹치면 저장하는 쪽이
 * 번호를 붙인다. 읽지 못하는 문장은 빈 목록이다.
 */
public final class QueryNameGenerator {

    /** 조건은 앞에서 이만큼만 이름에 넣는다 */
    static final int MAX_CONDITIONS = 3;

    private static final Set<String> STATEMENTS = Set.of("select", "insert", "update", "delete");
    private static final Set<String> WHERE_END = Set.of("group", "order", "limit", "offset", "having", "returning",
            "window", "union", "intersect", "except", "for", "fetch");
    private static final Set<String> FROM_END = Set.of("where", "group", "order", "limit", "offset", "having",
            "window", "union", "intersect", "except", "for", "fetch", "returning", "set", "values");
    private static final Set<String> NOT_COLUMNS = Set.of("not", "exists", "select", "case", "when", "then", "else",
            "end", "null", "true", "false", "and", "or", "is", "in", "like", "ilike", "between", "any", "all", "some",
            "distinct", "interval", "cast", "array", "current_date", "current_timestamp", "now");

    private QueryNameGenerator() {
    }

    /** 기본 이름부터 구분 정보를 덧붙인 이름 순. 읽지 못하면 빈 목록 */
    public static List<String> candidates(String sql) {
        Shape s;
        try {
            s = shape(SqlTokenizer.tokenize(sql));
        } catch (RuntimeException e) {
            return List.of();
        }
        if (s == null) {
            return List.of();
        }
        Set<String> names = new LinkedHashSet<>();
        String base = s.name(s.table, null);
        names.add(base);
        if (!s.joins.isEmpty()) {
            names.add(s.name(s.table + "With" + String.join("And", s.joins), null));
        }
        if (!s.columns.isEmpty()) {
            names.add(s.name(s.table, String.join("And", s.columns)));
            if (!s.joins.isEmpty()) {
                names.add(s.name(s.table + "With" + String.join("And", s.joins), String.join("And", s.columns)));
            }
        }
        return new ArrayList<>(names);
    }

    /** 기본 이름. 읽지 못하면 null */
    public static String name(String sql) {
        List<String> c = candidates(sql);
        return c.isEmpty() ? null : c.getFirst();
    }

    private static final class Shape {
        String verb;
        String limit = "";
        String table;
        final List<String> joins = new ArrayList<>();
        /** 고르는 열(1~2개일 때만) */
        final List<String> columns = new ArrayList<>();
        final List<String> conditions = new ArrayList<>();
        final List<String> connectors = new ArrayList<>();
        String order = "";

        String name(String target, String picked) {
            StringBuilder b = new StringBuilder(verb);
            if ("find".equals(verb)) {
                b.append(limit);
            }
            b.append(picked == null ? target : picked + "Of" + target);
            for (int i = 0; i < conditions.size(); i++) {
                b.append(i == 0 ? "By" : connectors.get(i - 1)).append(conditions.get(i));
            }
            b.append(order);
            return b.toString();
        }
    }

    private static Shape shape(List<SqlToken> tokens) {
        int[] depth = depths(tokens);
        int start = -1;
        for (int i = 0; i < tokens.size(); i++) {
            SqlToken t = tokens.get(i);
            if (depth[i] == 0 && t.type() == SqlToken.Type.WORD && STATEMENTS.contains(t.text())) {
                start = i;
                break;
            }
        }
        if (start < 0) {
            return null;
        }
        Shape s = new Shape();
        String command = tokens.get(start).text();
        int tableAt;
        switch (command) {
            case "select" -> {
                int from = find(tokens, depth, start + 1, "from");
                if (from < 0) {
                    return null;
                }
                s.verb = selectVerb(tokens, depth, start + 1, from, s);
                tableAt = from + 1;
            }
            case "insert" -> {
                s.verb = "insert";
                tableAt = find(tokens, depth, start + 1, "into") + 1;
            }
            case "update" -> {
                s.verb = "update";
                tableAt = start + 1;
            }
            default -> {
                s.verb = "delete";
                tableAt = find(tokens, depth, start + 1, "from") + 1;
            }
        }
        if (tableAt <= 0) {
            return null;
        }
        int[] next = new int[1];
        s.table = tableName(tokens, tableAt, next);
        if (s.table == null) {
            return null;
        }
        joins(tokens, depth, next[0], s);
        int where = find(tokens, depth, next[0], "where");
        if (where >= 0) {
            conditions(tokens, depth, where + 1, s);
        }
        order(tokens, depth, start, s);
        if ("find".equals(s.verb)) {
            limit(tokens, depth, start, s);
        }
        return s;
    }

    /** count(*)만 고르면 count, exists(...)면 exists, 그 밖에는 find. 열이 1~2개면 columns에 남긴다 */
    private static String selectVerb(List<SqlToken> tokens, int[] depth, int from, int to, Shape s) {
        List<List<SqlToken>> items = split(tokens, depth, from, to, ",");
        if (items.size() == 1 && !items.getFirst().isEmpty()) {
            List<SqlToken> item = items.getFirst();
            if (item.getFirst().isWord("count")) {
                return "count";
            }
            if (item.getFirst().isWord("exists")) {
                return "exists";
            }
        }
        if (items.size() <= 2) {
            for (List<SqlToken> item : items) {
                String column = plainColumn(item);
                if (column == null) {
                    s.columns.clear();
                    break;
                }
                s.columns.add(pascal(column));
            }
        }
        return "find";
    }

    /** 열 이름 하나(t.col, col, col as x)면 그 열. 식이나 *면 null */
    private static String plainColumn(List<SqlToken> item) {
        List<SqlToken> words = new ArrayList<>();
        for (SqlToken t : item) {
            if (t.isWord("as")) {
                break;
            }
            words.add(t);
        }
        if (words.size() == 1 && identifier(words.getFirst())) {
            return words.getFirst().text();
        }
        if (words.size() == 3 && identifier(words.get(0)) && words.get(1).isSymbol(".") && identifier(words.get(2))) {
            return words.get(2).text();
        }
        return null;
    }

    private static void joins(List<SqlToken> tokens, int[] depth, int from, Shape s) {
        for (int i = from; i < tokens.size(); i++) {
            SqlToken t = tokens.get(i);
            if (depth[i] != 0) {
                continue;
            }
            if (t.type() == SqlToken.Type.WORD && FROM_END.contains(t.text())) {
                return;
            }
            if (t.isWord("join") || t.isSymbol(",")) {
                int[] next = new int[1];
                String name = tableName(tokens, i + 1, next);
                if (name != null && !s.joins.contains(name)) {
                    s.joins.add(name);
                }
            }
        }
    }

    private static void conditions(List<SqlToken> tokens, int[] depth, int from, Shape s) {
        List<List<SqlToken>> parts = new ArrayList<>();
        List<String> before = new ArrayList<>();
        List<SqlToken> part = new ArrayList<>();
        String connector = "And";
        boolean between = false;
        for (int i = from; i < tokens.size(); i++) {
            SqlToken t = tokens.get(i);
            if (t.type() == SqlToken.Type.SEMICOLON
                    || depth[i] == 0 && t.type() == SqlToken.Type.WORD && WHERE_END.contains(t.text())) {
                break;
            }
            if (t.isWord("between")) {
                between = true;
            } else if (depth[i] == 0 && (t.isWord("and") || t.isWord("or"))) {
                if (between && t.isWord("and")) {
                    between = false;
                } else {
                    parts.add(part);
                    before.add(connector);
                    part = new ArrayList<>();
                    connector = t.isWord("or") ? "Or" : "And";
                    continue;
                }
            }
            part.add(t);
        }
        parts.add(part);
        before.add(connector);
        for (int i = 0; i < parts.size() && s.conditions.size() < MAX_CONDITIONS; i++) {
            String c = condition(parts.get(i));
            if (c == null) {
                continue;
            }
            if (!s.conditions.isEmpty()) {
                s.connectors.add(before.get(i));
            }
            s.conditions.add(c);
        }
    }

    /** 조건 하나 → 열 이름 + 연산자 접미사. 열을 못 찾으면 null */
    private static String condition(List<SqlToken> part) {
        String column = null;
        int at = -1;
        for (int i = 0; i < part.size(); i++) {
            SqlToken t = part.get(i);
            if (!identifier(t) || NOT_COLUMNS.contains(t.text())) {
                continue;
            }
            boolean call = i + 1 < part.size() && part.get(i + 1).isSymbol("(");
            boolean qualifier = i + 1 < part.size() && part.get(i + 1).isSymbol(".");
            if (call || qualifier) {
                continue;
            }
            column = t.text();
            at = i;
            break;
        }
        if (column == null) {
            return null;
        }
        return pascal(column) + operator(part, at + 1);
    }

    private static String operator(List<SqlToken> part, int from) {
        boolean not = false;
        for (int i = from; i < part.size(); i++) {
            SqlToken t = part.get(i);
            if (t.isSymbol(")")) {
                continue;
            }
            if (t.isWord("not")) {
                not = true;
                continue;
            }
            if (t.isWord("is")) {
                boolean isNot = i + 1 < part.size() && part.get(i + 1).isWord("not");
                return isNot ? "IsNotNull" : "IsNull";
            }
            if (t.isWord("in")) {
                return not ? "NotIn" : "In";
            }
            if (t.isWord("like") || t.isWord("ilike")) {
                return not ? "NotLike" : "Like";
            }
            if (t.isWord("between")) {
                return "Between";
            }
            if (t.isSymbol("=")) {
                return "";
            }
            if (t.isSymbol("!") || (t.isSymbol("<") && i + 1 < part.size() && part.get(i + 1).isSymbol(">"))) {
                return "Not";
            }
            if (t.isSymbol(">") || t.isSymbol("<")) {
                boolean equal = i + 1 < part.size() && part.get(i + 1).isSymbol("=");
                return (t.isSymbol(">") ? "GreaterThan" : "LessThan") + (equal ? "Equal" : "");
            }
            return "";
        }
        return "";
    }

    private static void order(List<SqlToken> tokens, int[] depth, int from, Shape s) {
        int at = find(tokens, depth, from, "order");
        if (at < 0 || at + 1 >= tokens.size() || !tokens.get(at + 1).isWord("by")) {
            return;
        }
        int i = at + 2;
        String column = null;
        for (; i < tokens.size(); i++) {
            SqlToken t = tokens.get(i);
            if (identifier(t) && !(i + 1 < tokens.size() && (tokens.get(i + 1).isSymbol(".") || tokens.get(i + 1).isSymbol("(")))) {
                column = t.text();
                i++;
                break;
            }
            if (t.type() == SqlToken.Type.NUMBER || t.isSymbol(",")) {
                return;
            }
        }
        if (column == null) {
            return;
        }
        boolean desc = i < tokens.size() && tokens.get(i).isWord("desc");
        s.order = "OrderBy" + pascal(column) + (desc ? "Desc" : "");
    }

    private static void limit(List<SqlToken> tokens, int[] depth, int from, Shape s) {
        int at = find(tokens, depth, from, "limit");
        if (at < 0 || at + 1 >= tokens.size()) {
            return;
        }
        SqlToken n = tokens.get(at + 1);
        if (n.type() == SqlToken.Type.NUMBER) {
            s.limit = "1".equals(n.text()) ? "First" : "Top" + n.text();
        } else if (n.type() == SqlToken.Type.POSITIONAL_PARAMETER || n.type() == SqlToken.Type.QUESTION_MARK) {
            s.limit = "Top";
        }
    }

    /** 테이블 참조(schema.table, "Table")의 PascalCase 이름. next[0]에 다음 위치 */
    private static String tableName(List<SqlToken> tokens, int at, int[] next) {
        int i = at;
        while (i < tokens.size() && (tokens.get(i).isWord("only") || tokens.get(i).isWord("lateral"))) {
            i++;
        }
        if (i >= tokens.size() || !identifier(tokens.get(i))) {
            next[0] = i;
            return null;
        }
        String name = tokens.get(i).text();
        i++;
        while (i + 1 < tokens.size() && tokens.get(i).isSymbol(".") && identifier(tokens.get(i + 1))) {
            name = tokens.get(i + 1).text();
            i += 2;
        }
        next[0] = i;
        return pascal(name);
    }

    private static boolean identifier(SqlToken t) {
        return t.type() == SqlToken.Type.WORD || t.type() == SqlToken.Type.QUOTED_IDENTIFIER;
    }

    /** 괄호 깊이 */
    private static int[] depths(List<SqlToken> tokens) {
        int[] depth = new int[tokens.size()];
        int d = 0;
        for (int i = 0; i < tokens.size(); i++) {
            SqlToken t = tokens.get(i);
            if (t.isSymbol(")")) {
                d = Math.max(0, d - 1);
            }
            depth[i] = d;
            if (t.isSymbol("(")) {
                d++;
            }
        }
        return depth;
    }

    private static int find(List<SqlToken> tokens, int[] depth, int from, String word) {
        for (int i = Math.max(0, from); i < tokens.size(); i++) {
            if (depth[i] == 0 && tokens.get(i).isWord(word)) {
                return i;
            }
        }
        return -1;
    }

    private static List<List<SqlToken>> split(List<SqlToken> tokens, int[] depth, int from, int to, String symbol) {
        List<List<SqlToken>> parts = new ArrayList<>();
        List<SqlToken> part = new ArrayList<>();
        for (int i = from; i < to; i++) {
            SqlToken t = tokens.get(i);
            if (depth[i] == 0 && t.isSymbol(symbol)) {
                parts.add(part);
                part = new ArrayList<>();
            } else if (!(depth[i] == 0 && t.isWord("distinct"))) {
                part.add(t);
            }
        }
        parts.add(part);
        return parts;
    }

    /** order_items → OrderItems */
    static String pascal(String name) {
        StringBuilder b = new StringBuilder();
        for (String piece : name.split("[^A-Za-z0-9]+")) {
            if (!piece.isEmpty()) {
                b.append(Character.toUpperCase(piece.charAt(0))).append(piece.substring(1).toLowerCase(Locale.ROOT));
            }
        }
        return b.isEmpty() ? "Query" : b.toString();
    }
}
