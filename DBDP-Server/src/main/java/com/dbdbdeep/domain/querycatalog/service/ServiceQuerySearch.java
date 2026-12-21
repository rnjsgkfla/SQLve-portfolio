package com.dbdbdeep.domain.querycatalog.service;

import com.dbdbdeep.domain.analysis.service.SqlRefStore;
import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.entity.DbEnvironment;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.dbservice.exception.ServiceNotFoundException;
import com.dbdbdeep.domain.dbservice.repository.DbServiceRepository;
import com.dbdbdeep.domain.querycatalog.dto.QueryParameterView;
import com.dbdbdeep.domain.querycatalog.dto.ServiceQueryTreeView;
import com.dbdbdeep.domain.querycatalog.dto.ServiceQueryView;
import com.dbdbdeep.domain.querycatalog.exception.ServiceQueryNotFoundException;
import com.dbdbdeep.domain.targetdb.service.SqlTables;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * 서비스에 있는 쿼리 검색(#196). 서비스 쿼리 목록(service_query: 이름·폴더·$n 문장)에서 시작해, 같은 지문의 실행 기록
 * (query_statement, 최근 7일)과 실제 문장(query_example)을 붙인다. 가져오기로만 넣은 실행 전 쿼리도 나온다.
 * 붙여 넣을 SQL은 실제 문장이 있으면 그것, 없으면 $n 문장이다. 쿼리 불러오기 창은 폴더 트리({@link #tree})로 전부를 받고,
 * 고른 쿼리만 추천 값까지 받는다({@link #detail}). 검색({@link #search})은 입력란 자동 완성용이다.
 */
@Service
public class ServiceQuerySearch {

    static final int DEFAULT_LIMIT = 20;
    static final int MAX_LIMIT = 100;
    /** 폴더가 없는 쿼리(백엔드가 이름만 지은 것)를 모으는 트리 폴더 이름 */
    static final String UNCLASSIFIED = "미분류";
    /** query_statement 저장 길이(QueryStatementStore.TEXT_LENGTH) */
    static final int STORED_LENGTH = 500;
    private static final Pattern PARAMETER = Pattern.compile("\\$\\d+");

    private final JdbcTemplate appDb;
    private final DbServiceRepository services;
    private final SqlRefStore sqlRefs;
    private final SqlDisplayMasking masking;
    private final DbConnectionRepository connections;
    private final QueryParameterSuggester suggester;

    public ServiceQuerySearch(JdbcTemplate appDb, DbServiceRepository services, SqlRefStore sqlRefs,
                              SqlDisplayMasking masking, DbConnectionRepository connections,
                              QueryParameterSuggester suggester) {
        this.appDb = appDb;
        this.services = services;
        this.sqlRefs = sqlRefs;
        this.masking = masking;
        this.connections = connections;
        this.suggester = suggester;
    }

    /**
     * 지문마다 실행 기록 하나: 실제 문장이 있는 것, 그다음 최근 것. 마지막 실행 시각은 스테이징·운영 중 가장 최근.
     * 뒤에 조건·정렬을 붙여 쓴다(첫 인자는 서비스 id)
     */
    private static final String ROWS = """
            select q.fingerprint, q.name, q.folder, q.sql as saved_sql,
                   s.connection_id, s.query, s.command, s.tables, s.last_seen, s.sql_text
              from service_query q
              left join lateral (
                   select qs.connection_id, qs.query, qs.command, qs.tables, e.sql_text,
                          max(qs.last_seen) over () as last_seen
                     from query_statement qs
                     join db_connection c on c.id = qs.connection_id
                     left join query_example e on e.connection_id = qs.connection_id and e.query_id = qs.query_id
                    where c.service_id = q.service_id and qs.fingerprint = q.fingerprint
                    order by (e.sql_text is null), qs.last_seen desc
                    limit 1) s on true
             where q.service_id = ?
            """;

    /**
     * 불러오기 창(검색·트리)에 보일 쿼리. 분석은 SELECT만 받으므로(SqlSafetyValidator) 실행 기록의 명령이 select가 아니거나,
     * 쓰는 테이블이 시스템 카탈로그·통계 뷰(pg_*, pg_catalog, information_schema)뿐이거나 없는(select 1) 쿼리는 뺀다.
     * 모니터링 도구·운영자가 대상 DB에 날린 조회(pg_stat_statements 등)와 ANALYZE·SET 같은 문장이 여기에 걸린다.
     * 사람이 폴더를 준 쿼리와 실행 기록이 없는 쿼리(시연·가져온 쿼리)는 그대로 보인다. 상세(id로 조회)는 거르지 않는다.
     */
    private static final String VISIBLE = """
               and (q.folder is not null or s.command is null
                    or (s.command = 'select' and exists (
                        select 1 from unnest(s.tables) t
                         where t !~* '^(pg_catalog|information_schema)\\.' and t !~* '^pg_')))
            """;

    /**
     * q가 비면 최근 실행 순(실행 기록 없는 쿼리는 뒤). 이름·폴더·문장 부분 일치(대소문자 무시). 입력란 자동 완성용이라
     * 추천 값은 넣지 않는다(고른 뒤 {@link #detail})
     */
    public List<ServiceQueryView> search(UUID serviceId, String q, Integer limit) {
        requireService(serviceId);
        int n = limit == null || limit < 1 ? DEFAULT_LIMIT : Math.min(limit, MAX_LIMIT);
        String pattern = q == null || q.isBlank() ? null : "%" + escape(q.strip()) + "%";
        List<Row> rows = appDb.query(ROWS + VISIBLE + """
                   and (cast(? as text) is null or q.name ilike ? or q.folder ilike ? or q.sql ilike ? or s.query ilike ?)
                 order by s.last_seen desc nulls last, q.folder nulls last, q.name
                 limit ?""", ServiceQuerySearch::row, serviceId, pattern, pattern, pattern, pattern, pattern, n);
        return rows.stream().map(r -> view(r, null, false)).toList();
    }

    /**
     * 쿼리 불러오기 창의 폴더 트리. 서비스 쿼리 전부({@link #VISIBLE}), 폴더 이름순(미분류는 끝), 폴더 안은 이름순.
     * 문장은 $n 틀이지만 정규화되지 않은 문장(유틸리티 문장)이나 가져온 틀에 리터럴이 있을 수 있어, 검색·상세처럼 화면 가리기를 따른다
     */
    public ServiceQueryTreeView tree(UUID serviceId) {
        requireService(serviceId);
        List<Row> rows = appDb.query(ROWS + VISIBLE + " order by q.folder nulls last, q.name", ServiceQuerySearch::row,
                serviceId);
        Map<String, List<ServiceQueryTreeView.File>> folders = new LinkedHashMap<>();
        for (Row r : rows) {
            String template = template(r);
            folders.computeIfAbsent(r.folder() != null ? r.folder() : UNCLASSIFIED, f -> new ArrayList<>())
                    .add(new ServiceQueryTreeView.File(r.fingerprint(), r.name(), masking.sql(template),
                            hasParameters(template), command(r, template), r.lastSeen()));
        }
        return new ServiceQueryTreeView(folders.entrySet().stream()
                .map(e -> new ServiceQueryTreeView.Folder(e.getKey(), e.getValue())).toList());
    }

    /** 고른 쿼리 하나. $n 자리 추천 값(스테이징 통계)까지 */
    public ServiceQueryView detail(UUID serviceId, String fingerprint) {
        requireService(serviceId);
        List<Row> rows = appDb.query(ROWS + " and q.fingerprint = ?", ServiceQuerySearch::row, serviceId, fingerprint);
        if (rows.isEmpty()) {
            throw new ServiceQueryNotFoundException();
        }
        // 추천 값은 스테이징 연결에서 읽는다(없으면 그 문장의 연결, 테이블 조회는 하지 않음)
        UUID staging = connections.findByServiceIdAndEnvironment(serviceId, DbEnvironment.STAGING)
                .map(DbConnection::getId).orElse(null);
        return view(rows.getFirst(), staging, true);
    }

    private void requireService(UUID serviceId) {
        if (!services.existsById(serviceId)) {
            throw new ServiceNotFoundException();
        }
    }

    private static Row row(ResultSet rs, int i) throws SQLException {
        Array tables = rs.getArray("tables");
        Timestamp lastSeen = rs.getTimestamp("last_seen");
        return new Row(rs.getString("fingerprint"), rs.getObject("connection_id", UUID.class), rs.getString("query"),
                rs.getString("saved_sql"), rs.getString("command"),
                tables == null ? null : List.of((String[]) tables.getArray()),
                lastSeen == null ? null : lastSeen.toInstant(), rs.getString("name"), rs.getString("folder"),
                rs.getString("sql_text"));
    }

    /** $n 문장: 보관한 전체 문장, 없으면(옛 이름 이전 뒤 아직 못 채움) 실행 기록 저장본(500자에서 잘릴 수 있음) */
    private static String template(Row r) {
        return r.saved() != null ? r.saved() : r.query();
    }

    private static boolean hasParameters(String template) {
        return template != null && PARAMETER.matcher(template).find();
    }

    /** 실행 기록이 없으면(가져온 실행 전 쿼리) 문장에서 계산 */
    private static String command(Row r, String template) {
        return r.command() != null ? r.command() : SqlTables.command(template);
    }

    private ServiceQueryView view(Row r, UUID staging, boolean withParameters) {
        String template = template(r);
        String sql = r.example() != null ? r.example() : template;
        String command = command(r, template);
        List<String> tables = r.tables() != null ? r.tables() : SqlTables.of(template);
        boolean parameters = r.example() == null && hasParameters(template);
        boolean truncated = r.example() == null && r.saved() == null && r.query() != null
                && r.query().length() >= STORED_LENGTH;
        String ref = r.example() != null && "select".equals(command) ? sqlRefs.issue(r.connectionId(), r.example()) : null;
        UUID catalog = staging != null ? staging : r.connectionId();
        List<QueryParameterView> params = withParameters && parameters && !truncated && catalog != null
                ? suggester.suggest(template, catalog, staging != null, tables, !masking.enabled()) : List.of();
        return new ServiceQueryView(r.fingerprint(), r.name(), r.folder(), masking.enabled() ? null : sql,
                masking.sql(sql), parameters, truncated, ref, command, tables, r.lastSeen(), params);
    }

    /** ilike 특수 문자(%, _, \) */
    static String escape(String q) {
        return q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    /** saved: service_query.sql. 실행 기록이 없으면 connectionId·query·command·tables·lastSeen·example은 null */
    private record Row(String fingerprint, UUID connectionId, String query, String saved, String command, List<String> tables,
                       Instant lastSeen, String name, String folder, String example) {
    }
}
