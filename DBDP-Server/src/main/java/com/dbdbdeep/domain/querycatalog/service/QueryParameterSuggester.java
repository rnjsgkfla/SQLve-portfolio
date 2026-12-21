package com.dbdbdeep.domain.querycatalog.service;

import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.querycatalog.dto.QueryParameterView;
import com.dbdbdeep.domain.targetdb.service.QueryParameterMapper;
import com.dbdbdeep.domain.targetdb.service.QueryParameterMapper.Parameter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * $n 자리의 열 형과 추천 값(#199). 대상 DB의 카탈로그(pg_attribute)와 통계(pg_stats)를 읽고, 통계가 없으면
 * 스테이징 연결에서만 테이블 1건을 조회한다(운영 연결에는 테이블 조회를 하지 않는다). 실패하면 그 자리는 형·값이 null이다.
 */
@Slf4j
@Component
public class QueryParameterSuggester {

    static final String LIMIT_DEFAULT = "10";
    static final String OFFSET_DEFAULT = "0";
    private static final Set<String> BARE_TYPES = Set.of("smallint", "integer", "bigint", "numeric", "real",
            "double precision", "boolean", "decimal", "oid");

    private final TargetDataSourceRegistry dataSources;

    public QueryParameterSuggester(TargetDataSourceRegistry dataSources) {
        this.dataSources = dataSources;
    }

    /**
     * @param catalog       카탈로그·통계를 읽을 연결
     * @param stagingLookup true면 통계가 없을 때 테이블에서 1건 조회(스테이징 연결일 때만)
     * @param tables        문장이 쓰는 테이블(열의 테이블을 모를 때 후보)
     * @param withValues    false면 추천 값을 넣지 않는다(화면 가리기)
     */
    public List<QueryParameterView> suggest(String sql, UUID catalog, boolean stagingLookup, List<String> tables,
                                            boolean withValues) {
        List<Parameter> params = QueryParameterMapper.map(sql);
        if (params.isEmpty()) {
            return List.of();
        }
        JdbcTemplate target = null;
        if (catalog != null) {
            try {
                target = new JdbcTemplate(dataSources.get(catalog));
                target.setQueryTimeout(5);
            } catch (RuntimeException e) {
                log.debug("추천 값 연결 실패 connectionId={} {}", catalog, e.toString());
            }
        }
        List<QueryParameterView> views = new ArrayList<>(params.size());
        for (Parameter p : params) {
            views.add(view(p, target, stagingLookup, tables, withValues));
        }
        return views;
    }

    private QueryParameterView view(Parameter p, JdbcTemplate target, boolean stagingLookup, List<String> tables,
                                    boolean withValues) {
        if ("LIMIT".equals(p.kind()) || "OFFSET".equals(p.kind())) {
            String v = "LIMIT".equals(p.kind()) ? LIMIT_DEFAULT : OFFSET_DEFAULT;
            return new QueryParameterView(p.index(), p.kind(), null, null, "bigint", v, v);
        }
        if (!"COLUMN".equals(p.kind()) || target == null) {
            return new QueryParameterView(p.index(), p.kind(), p.table(), p.column(), null, null, null);
        }
        try {
            String table = p.table();
            String type = table == null ? null : type(target, table, p.column());
            if (type == null) {
                for (String candidate : tables) {
                    type = type(target, candidate, p.column());
                    if (type != null) {
                        table = candidate;
                        break;
                    }
                }
            }
            if (type == null) {
                return new QueryParameterView(p.index(), p.kind(), p.table(), p.column(), null, null, null);
            }
            String value = withValues ? value(target, table, p.column(), stagingLookup) : null;
            return new QueryParameterView(p.index(), p.kind(), table, p.column(), type, value, literal(value, type));
        } catch (RuntimeException e) {
            log.debug("추천 값 조회 실패 {}.{} {}", p.table(), p.column(), e.toString());
            return new QueryParameterView(p.index(), p.kind(), p.table(), p.column(), null, null, null);
        }
    }

    private static String type(JdbcTemplate target, String table, String column) {
        List<String> found = target.queryForList("""
                select format_type(a.atttypid, a.atttypmod) from pg_attribute a
                 where a.attrelid = to_regclass(?) and a.attname = ? and a.attnum > 0 and not a.attisdropped""",
                String.class, table, column);
        return found.isEmpty() ? null : found.getFirst();
    }

    /** 자주 나오는 값 → 분포 중간값 → (스테이징) 테이블 1건 */
    private static String value(JdbcTemplate target, String table, String column, boolean stagingLookup) {
        List<String[]> stats = target.query("""
                select s.most_common_vals::text, s.histogram_bounds::text
                  from pg_stats s join pg_class c on c.relname = s.tablename
                  join pg_namespace n on n.oid = c.relnamespace and n.nspname = s.schemaname
                 where c.oid = to_regclass(?) and s.attname = ?""",
                (rs, i) -> new String[] {rs.getString(1), rs.getString(2)}, table, column);
        if (!stats.isEmpty()) {
            List<String> common = PgArray.parse(stats.getFirst()[0]);
            if (!common.isEmpty()) {
                return common.getFirst();
            }
            List<String> bounds = PgArray.parse(stats.getFirst()[1]);
            if (!bounds.isEmpty()) {
                return bounds.get(bounds.size() / 2);
            }
        }
        if (!stagingLookup) {
            return null;
        }
        String col = quote(column);
        List<String> one = target.queryForList(
                "select " + col + "::text from " + qualified(table) + " where " + col + " is not null limit 1",
                String.class);
        return one.isEmpty() ? null : one.getFirst();
    }

    static String literal(String value, String type) {
        if (value == null) {
            return null;
        }
        String base = type == null ? "" : type.toLowerCase(Locale.ROOT).replaceAll("\\(.*\\)", "").strip();
        if (BARE_TYPES.contains(base)) {
            return value;
        }
        return "'" + value.replace("'", "''") + "'";
    }

    private static String qualified(String table) {
        String[] parts = table.split("\\.");
        StringBuilder b = new StringBuilder();
        for (String part : parts) {
            if (!b.isEmpty()) {
                b.append('.');
            }
            b.append(quote(part));
        }
        return b.toString();
    }

    private static String quote(String identifier) {
        return '"' + identifier.replace("\"", "\"\"") + '"';
    }

    /** Postgres 배열 표기({a,"b c",NULL}) → 값 목록(NULL은 뺀다) */
    static final class PgArray {

        private PgArray() {
        }

        static List<String> parse(String text) {
            List<String> values = new ArrayList<>();
            if (text == null || text.length() < 2 || text.charAt(0) != '{') {
                return values;
            }
            StringBuilder cur = new StringBuilder();
            boolean quoted = false;
            boolean wasQuoted = false;
            for (int i = 1; i < text.length() - 1; i++) {
                char ch = text.charAt(i);
                if (quoted) {
                    if (ch == '\\' && i + 1 < text.length() - 1) {
                        cur.append(text.charAt(++i));
                    } else if (ch == '"') {
                        quoted = false;
                    } else {
                        cur.append(ch);
                    }
                } else if (ch == '"') {
                    quoted = true;
                    wasQuoted = true;
                } else if (ch == ',') {
                    add(values, cur, wasQuoted);
                    cur.setLength(0);
                    wasQuoted = false;
                } else {
                    cur.append(ch);
                }
            }
            add(values, cur, wasQuoted);
            return values;
        }

        private static void add(List<String> values, StringBuilder cur, boolean quoted) {
            String v = cur.toString();
            if (!quoted && (v.isEmpty() || v.equals("NULL"))) {
                return;
            }
            values.add(v);
        }
    }
}
