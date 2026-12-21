package com.dbdbdeep.domain.targetdb.service;

import com.dbdbdeep.domain.plan.dto.PlanNode;
import com.dbdbdeep.domain.plan.dto.PlanNode.SqlSpan;
import com.dbdbdeep.domain.plan.dto.PlanView;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 실행계획 노드 ↔ SQL 위치(#117). EXPLAIN에는 원문 위치가 없어 토큰으로 근사한다.
 *
 * <ul>
 *   <li>Scan: FROM·JOIN 절의 테이블 참조(별칭이 같은 것, 없으면 테이블 이름이 같은 것)</li>
 *   <li>CTE Scan: WITH 정의(이름부터 닫는 괄호까지)</li>
 *   <li>Join: 조인 조건에 나온 {@code 별칭.열}이 SQL에 나오는 곳</li>
 *   <li>Sort: ORDER BY 절, Aggregate·Group: GROUP BY 절</li>
 * </ul>
 * 못 찾으면 빈 배열이다. 위치는 넘겨받은 SQL(화면에 보여 주는 문장, 가렸으면 가린 문장) 기준이다.
 */
public final class SqlSpans {

    private static final Set<String> CLAUSE_END = Set.of("where", "group", "order", "having", "limit", "offset",
            "union", "intersect", "except", "window", "returning", "on", "using", "select", "fetch", "for", "set",
            "values");
    private static final Set<String> JOIN_WORDS = Set.of("join", "inner", "left", "right", "full", "cross",
            "natural", "outer", "lateral");
    private static final Pattern QUALIFIED = Pattern.compile("([A-Za-z_][A-Za-z0-9_$]*)\\.([A-Za-z_][A-Za-z0-9_$]*)");

    private SqlSpans() {
    }

    record TableRef(String name, String alias, int start, int end) {
    }

    record Cte(String name, int start, int end) {
    }

    record Clause(String keyword, int start, int end) {
    }

    /** 노드마다 sqlSpans를 채운다. SQL이 없거나 토큰으로 나눌 수 없으면 그대로 돌려준다(sqlSpans null) */
    public static PlanView attach(PlanView view, String sql) {
        if (view == null || sql == null || sql.isBlank()) {
            return view;
        }
        List<SqlToken> tokens;
        try {
            tokens = SqlTokenizer.tokenize(sql);
        } catch (RuntimeException e) {
            return view;
        }
        Parsed parsed = parse(tokens);
        return new PlanView(attach(view.root(), parsed), view.summary());
    }

    private static PlanNode attach(PlanNode node, Parsed parsed) {
        List<PlanNode> children = node.children() == null ? null
                : node.children().stream().map(c -> attach(c, parsed)).toList();
        return node.toBuilder().sqlSpans(spans(node, parsed)).children(children).build();
    }

    static List<SqlSpan> spans(PlanNode node, Parsed parsed) {
        String type = node.nodeType() == null ? "" : node.nodeType();
        if ("CTE Scan".equals(type) && node.cteName() != null) {
            return parsed.ctes.stream().filter(c -> c.name.equalsIgnoreCase(node.cteName()))
                    .map(c -> new SqlSpan(c.start, c.end)).toList();
        }
        if (node.relationName() != null) {
            return tableSpans(node, parsed);
        }
        if (type.endsWith("Join") || "Nested Loop".equals(type)) {
            return columnSpans(parsed, node.hashCond(), node.mergeCond(), node.joinFilter());
        }
        if ("Sort".equals(type) || "Incremental Sort".equals(type)) {
            return clauseSpans(parsed, "order");
        }
        if ("Aggregate".equals(type) || "Group".equals(type)) {
            return node.groupKey() == null || node.groupKey().isEmpty() ? List.of() : clauseSpans(parsed, "group");
        }
        return List.of();
    }

    private static List<SqlSpan> tableSpans(PlanNode node, Parsed parsed) {
        String alias = node.alias();
        List<SqlSpan> byAlias = parsed.tables.stream()
                .filter(t -> alias != null && alias.equalsIgnoreCase(t.alias != null ? t.alias : bare(t.name)))
                .map(t -> new SqlSpan(t.start, t.end)).toList();
        if (!byAlias.isEmpty()) {
            return byAlias;
        }
        return parsed.tables.stream().filter(t -> node.relationName().equalsIgnoreCase(bare(t.name)))
                .map(t -> new SqlSpan(t.start, t.end)).toList();
    }

    /** 조건식의 별칭.열이 SQL에 나오는 곳(중복 제거, 위치 순) */
    private static List<SqlSpan> columnSpans(Parsed parsed, String... conditions) {
        Set<String> wanted = new LinkedHashSet<>();
        for (String condition : conditions) {
            if (condition == null) {
                continue;
            }
            Matcher m = QUALIFIED.matcher(condition);
            while (m.find()) {
                wanted.add(m.group(1).toLowerCase(Locale.ROOT) + "." + m.group(2).toLowerCase(Locale.ROOT));
            }
        }
        if (wanted.isEmpty()) {
            return List.of();
        }
        List<SqlSpan> spans = new ArrayList<>();
        List<SqlToken> t = parsed.tokens;
        for (int i = 0; i + 2 < t.size(); i++) {
            if (t.get(i).type() == SqlToken.Type.WORD && t.get(i + 1).isSymbol(".")
                    && t.get(i + 2).type() == SqlToken.Type.WORD
                    && wanted.contains(t.get(i).text() + "." + t.get(i + 2).text())) {
                spans.add(new SqlSpan(t.get(i).start(), t.get(i + 2).end()));
            }
        }
        return spans;
    }

    private static List<SqlSpan> clauseSpans(Parsed parsed, String keyword) {
        return parsed.clauses.stream().filter(c -> c.keyword.equals(keyword)).map(c -> new SqlSpan(c.start, c.end)).toList();
    }

    private static String bare(String name) {
        int dot = name.lastIndexOf('.');
        return dot < 0 ? name : name.substring(dot + 1);
    }

    /** 토큰에서 뽑은 테이블 참조·WITH 정의·ORDER BY·GROUP BY 절 */
    static final class Parsed {
        final List<SqlToken> tokens;
        final List<TableRef> tables = new ArrayList<>();
        final List<Cte> ctes = new ArrayList<>();
        final List<Clause> clauses = new ArrayList<>();

        Parsed(List<SqlToken> tokens) {
            this.tokens = tokens;
        }
    }

    static Parsed parse(List<SqlToken> t) {
        Parsed p = new Parsed(t);
        int[] close = matchingParens(t);
        for (int i = 0; i < t.size(); i++) {
            SqlToken tok = t.get(i);
            if (tok.isWord("with") || (tok.isSymbol(",") && inWithList(t, i))) {
                readCte(t, i + 1, close, p);
            }
            if (tok.isWord("from") || tok.isWord("join")) {
                readFromList(t, i + 1, p);
            }
            if ((tok.isWord("order") || tok.isWord("group")) && i + 1 < t.size() && t.get(i + 1).isWord("by")) {
                p.clauses.add(new Clause(tok.text(), tok.start(), clauseEnd(t, i + 2, close)));
            }
        }
        return p;
    }

    /** name [ (cols) ] AS [NOT] [MATERIALIZED] ( ... ) */
    private static void readCte(List<SqlToken> t, int i, int[] close, Parsed p) {
        if (i < t.size() && t.get(i).isWord("recursive")) {
            i++;
        }
        if (i >= t.size() || !isName(t.get(i))) {
            return;
        }
        SqlToken name = t.get(i);
        int j = i + 1;
        if (j < t.size() && t.get(j).isSymbol("(") && close[j] > 0) {
            j = close[j] + 1;
        }
        if (j >= t.size() || !t.get(j).isWord("as")) {
            return;
        }
        j++;
        while (j < t.size() && (t.get(j).isWord("not") || t.get(j).isWord("materialized"))) {
            j++;
        }
        if (j < t.size() && t.get(j).isSymbol("(") && close[j] > 0) {
            p.ctes.add(new Cte(unquote(name), name.start(), t.get(close[j]).end()));
        }
    }

    /** 바로 앞 CTE 정의의 닫는 괄호 뒤 쉼표인지 */
    private static boolean inWithList(List<SqlToken> t, int comma) {
        return comma > 0 && t.get(comma - 1).isSymbol(")") && comma + 2 < t.size()
                && isName(t.get(comma + 1)) && (t.get(comma + 2).isWord("as") || t.get(comma + 2).isSymbol("("));
    }

    /** FROM·JOIN 뒤 테이블 참조들. 쉼표로 이어진 목록도 읽는다. 서브쿼리 ( 는 건너뛴다 */
    private static void readFromList(List<SqlToken> t, int i, Parsed p) {
        while (i < t.size()) {
            while (i < t.size() && t.get(i).type() == SqlToken.Type.WORD && JOIN_WORDS.contains(t.get(i).text())
                    && !t.get(i).isWord("join")) {
                i++;
            }
            if (i >= t.size() || !isName(t.get(i)) || isKeyword(t.get(i))) {
                return;
            }
            int start = t.get(i).start();
            StringBuilder name = new StringBuilder(unquote(t.get(i)));
            int end = t.get(i).end();
            i++;
            while (i + 1 < t.size() && t.get(i).isSymbol(".") && isName(t.get(i + 1))) {
                name.append('.').append(unquote(t.get(i + 1)));
                end = t.get(i + 1).end();
                i += 2;
            }
            if (i < t.size() && t.get(i).isSymbol("(")) {
                return; // 함수 호출(generate_series 등)
            }
            String alias = null;
            if (i < t.size() && t.get(i).isWord("as")) {
                i++;
            }
            if (i < t.size() && isName(t.get(i)) && !isKeyword(t.get(i))) {
                alias = unquote(t.get(i));
                end = t.get(i).end();
                i++;
            }
            p.tables.add(new TableRef(name.toString(), alias, start, end));
            if (i < t.size() && t.get(i).isSymbol(",")) {
                i++;
            } else {
                return;
            }
        }
    }

    /** ORDER BY·GROUP BY 절의 끝: 같은 괄호 깊이에서 다음 절 키워드나 닫는 괄호, ; 앞 */
    private static int clauseEnd(List<SqlToken> t, int i, int[] close) {
        int end = t.get(Math.max(0, i - 1)).end();
        while (i < t.size()) {
            SqlToken tok = t.get(i);
            if (tok.isSymbol(")") || tok.type() == SqlToken.Type.SEMICOLON
                    || (tok.type() == SqlToken.Type.WORD && (CLAUSE_END.contains(tok.text()) || tok.isWord("order")))) {
                break;
            }
            if (tok.isSymbol("(") && close[i] > 0) {
                end = t.get(close[i]).end();
                i = close[i] + 1;
                continue;
            }
            end = tok.end();
            i++;
        }
        return end;
    }

    private static int[] matchingParens(List<SqlToken> t) {
        int[] close = new int[t.size()];
        java.util.ArrayDeque<Integer> open = new java.util.ArrayDeque<>();
        for (int i = 0; i < t.size(); i++) {
            if (t.get(i).isSymbol("(")) {
                open.push(i);
            } else if (t.get(i).isSymbol(")") && !open.isEmpty()) {
                close[open.pop()] = i;
            }
        }
        return close;
    }

    private static boolean isName(SqlToken tok) {
        return tok.type() == SqlToken.Type.WORD || tok.type() == SqlToken.Type.QUOTED_IDENTIFIER;
    }

    private static boolean isKeyword(SqlToken tok) {
        return tok.type() == SqlToken.Type.WORD && (CLAUSE_END.contains(tok.text()) || JOIN_WORDS.contains(tok.text())
                || tok.text().equals("as"));
    }

    private static String unquote(SqlToken tok) {
        return tok.type() == SqlToken.Type.QUOTED_IDENTIFIER ? tok.text().substring(1, tok.text().length() - 1)
                : tok.text();
    }
}
