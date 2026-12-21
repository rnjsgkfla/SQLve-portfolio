package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.dashboard.exception.DashboardMetricsNotFoundException;
import com.dbdbdeep.domain.dashboard.exception.TargetDbUnavailableException;
import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** 쿼리별 누적 카운터(pg_stat_statements). 이 서비스 계정의 SQL은 뺀다 */
@Component
public class QueryCounterReader {

    /** 쿼리 하나의 식별자 */
    public record Key(long queryId, String username) {
    }

    public record Counter(long calls, double execMs, long blksRead, long blksHit) {
    }

    public record Snapshot(Instant at, String source, Map<Key, Counter> counters) {
    }

    private static final String SCHEMA = """
            select quote_ident(n.nspname) from pg_extension e join pg_namespace n on n.oid = e.extnamespace
             where e.extname = 'pg_stat_statements'""";
    private static final String SOURCE = """
            select clock_timestamp() as at, pg_postmaster_start_time()::text || '/' || oid as source from pg_database where datname = current_database()""";

    private final TargetDataSourceRegistry dataSources;

    public QueryCounterReader(TargetDataSourceRegistry dataSources) {
        this.dataSources = dataSources;
    }

    public Snapshot read(UUID connectionId) {
        JdbcTemplate target = target(connectionId);
        try {
            Map<Key, Counter> counters = new HashMap<>();
            // 다른 계정의 queryid는 pg_read_all_stats가 있어야 보인다
            target.query("""
                    select p.queryid, r.rolname, sum(p.calls)::bigint as calls, sum(p.total_exec_time)::float8 as exec_ms,
                           sum(p.shared_blks_read)::bigint as blks_read, sum(p.shared_blks_hit)::bigint as blks_hit
                      from %s.pg_stat_statements(false) p
                      join pg_database d on d.oid = p.dbid and d.datname = current_database()
                      join pg_roles r on r.oid = p.userid and r.rolname <> current_user
                     where p.queryid is not null and p.queryid <> 0
                     group by p.queryid, r.rolname""".formatted(schema(target)), rs -> {
                counters.put(new Key(rs.getLong("queryid"), rs.getString("rolname")),
                        new Counter(rs.getLong("calls"), rs.getDouble("exec_ms"), rs.getLong("blks_read"),
                                rs.getLong("blks_hit")));
            });
            return target.queryForObject(SOURCE, (rs, n) ->
                    new Snapshot(rs.getTimestamp("at").toInstant(), rs.getString("source"), counters));
        } catch (DataAccessException e) {
            throw new TargetDbUnavailableException();
        }
    }

    /** 문장 원문(상수는 $n), 화면용으로 500자까지 */
    public Map<Long, String> texts(UUID connectionId, Collection<Long> queryIds) {
        return texts(connectionId, queryIds, 500);
    }

    /** 문장 원문(상수는 $n), maxLength자까지. 관심 쿼리 지문 비교(#126)는 문장 전체가 필요하다 */
    public Map<Long, String> texts(UUID connectionId, Collection<Long> queryIds, int maxLength) {
        JdbcTemplate target = target(connectionId);
        try {
            Map<Long, String> texts = new HashMap<>();
            target.query(con -> {
                var ps = con.prepareStatement("select queryid, left(query, %d) as query from %s.pg_stat_statements where queryid = any(?)"
                        .formatted(maxLength, schema(target)));
                ps.setArray(1, con.createArrayOf("bigint", queryIds.toArray()));
                return ps;
            }, rs -> {
                texts.put(rs.getLong("queryid"), rs.getString("query"));
            });
            return texts;
        } catch (DataAccessException e) {
            throw new TargetDbUnavailableException();
        }
    }

    /**
     * 같은 query_id로 실행 중이거나 막 끝난 세션의 실제 문장(상수 포함, #136). 쿼리마다 가장 최근에 시작한 1건.
     * pg_stat_activity.query_id는 compute_query_id가 켜져 있어야 채워진다. 다른 계정 세션은 pg_read_all_stats가 있어야 보인다.
     * track_activity_query_size에서 잘린 문장은 분석할 수 없어 뺀다(#199)
     */
    public Map<Long, String> examples(UUID connectionId, Collection<Long> queryIds) {
        JdbcTemplate target = target(connectionId);
        try {
            Map<Long, String> examples = new HashMap<>();
            target.query(con -> {
                var ps = con.prepareStatement("""
                        select distinct on (query_id) query_id, query from pg_stat_activity
                         where datname = current_database() and pid <> pg_backend_pid() and usename <> current_user
                           and query_id = any(?) and query <> ''
                           and octet_length(query) < (select setting::int - 1 from pg_settings
                                                       where name = 'track_activity_query_size')
                         order by query_id, query_start desc nulls last""");
                ps.setArray(1, con.createArrayOf("bigint", queryIds.toArray()));
                return ps;
            }, rs -> {
                examples.put(rs.getLong("query_id"), rs.getString("query"));
            });
            return examples;
        } catch (DataAccessException e) {
            throw new TargetDbUnavailableException();
        }
    }

    private JdbcTemplate target(UUID connectionId) {
        JdbcTemplate target = new JdbcTemplate(dataSources.get(connectionId));
        target.setQueryTimeout(10);
        return target;
    }

    private static String schema(JdbcTemplate target) {
        List<String> schema = target.queryForList(SCHEMA, String.class);
        if (schema.isEmpty()) {
            throw new DashboardMetricsNotFoundException();
        }
        return schema.getFirst();
    }
}
