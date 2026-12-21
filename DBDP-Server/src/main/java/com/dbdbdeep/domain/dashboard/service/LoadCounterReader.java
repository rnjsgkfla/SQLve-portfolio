package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.dashboard.exception.DashboardMetricsNotFoundException;
import com.dbdbdeep.domain.dashboard.exception.TargetDbUnavailableException;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 대상 DB의 누적 카운터 읽기(읽기 전용 통계 뷰만 쓴다).
 *
 * <p>SQL 실행 횟수와 시간은 이 서비스 계정이 실행한 것을 뺀다. 지표 조회와 분석 실행이 서비스 부하로 보이지 않게 하기 위해서다.
 * 커밋 수(pg_stat_database)는 계정별로 나뉘지 않아 포함된다.
 */
@Component
public class LoadCounterReader {

    /** 확장이 다른 스키마에 설치될 수 있어 스키마를 먼저 찾는다 */
    private static final String EXTENSION_SCHEMA = """
            select quote_ident(n.nspname) from pg_extension e join pg_namespace n on n.oid = e.extnamespace
             where e.extname = 'pg_stat_statements'""";

    /**
     * showtext = false: SQL 원문을 읽지 않아 가볍다.
     * 병렬 작업자 하나가 xact_commit에 커밋 2개를 남기므로(PostgreSQL 18.6에서 잰 값) 작업자 수의 2배를 뺀다. 이 열은 PostgreSQL 18부터 있어
     * 없으면 빼지 않는다(jsonb로 읽어 버전과 상관없이 같은 SQL을 쓴다).
     */
    private static final String COUNTERS = """
            select clock_timestamp() as at,
                   pg_postmaster_start_time()::text || '/' || d.datid as source,
                   s.calls, s.exec_ms,
                   d.xact_commit - 2 * coalesce((to_jsonb(d) ->> 'parallel_workers_launched')::bigint, 0) as commits
              from pg_stat_database d
              cross join lateral (
                   select coalesce(sum(p.calls), 0)::bigint as calls,
                          coalesce(sum(p.total_exec_time), 0)::float8 as exec_ms
                     from %s.pg_stat_statements(false) p
                    where p.dbid = d.datid and p.userid <> (select oid from pg_roles where rolname = current_user)
              ) s
             where d.datname = current_database()""";

    /**
     * 락 대기는 잰 순간의 값(#77). 대기 시간은 문장 시작(state_change)이 아니라 락을 기다리기 시작한 때(pg_locks.waitstart,
     * PostgreSQL 14+)부터 잰다. 오래 돌던 쿼리가 잠깐 락에 걸린 것을 긴 대기로 보지 않기 위해서다(CurrentSessionReader와 같은 기준).
     * advisory(앱이 일부러 거는 작업 큐 락)와 extend(테이블 확장, 대량 INSERT에서 흔한 짧은 대기)는 행·테이블 경합이 아니라 뺀다.
     * 다른 계정의 세션은 pg_read_all_stats가 있어야 보인다.
     * 데드락·세션 종료 수(#85 ②)의 sessions_* 열은 PostgreSQL 14부터 있어 jsonb로 읽고 없으면 0이다.
     */
    private static final String DATABASE = """
            select d.blks_read, d.blks_hit, d.temp_bytes, w.waiters, w.longest, d.deadlocks,
                   coalesce((to_jsonb(d) ->> 'sessions_fatal')::bigint, 0) as sessions_fatal,
                   coalesce((to_jsonb(d) ->> 'sessions_killed')::bigint, 0) as sessions_killed,
                   coalesce((to_jsonb(d) ->> 'sessions_abandoned')::bigint, 0) as sessions_abandoned
              from pg_stat_database d
              cross join (select count(distinct l.pid)::int as waiters,
                                 coalesce(max(extract(epoch from clock_timestamp() - coalesce(l.waitstart, a.state_change))), 0)::float8 as longest
                            from pg_locks l join pg_stat_activity a on a.pid = l.pid
                           where not l.granted and a.datname = current_database()
                             and l.locktype not in ('advisory', 'extend')) w
             where d.datname = current_database()""";

    /** pg_stat_statements가 shared_preload_libraries에 없다 */
    private static final String NOT_LOADED = "55000";

    private final TargetDataSourceRegistry dataSources;

    public LoadCounterReader(TargetDataSourceRegistry dataSources) {
        this.dataSources = dataSources;
    }

    /** 저장용: 부하 카운터와 블록 읽기, 임시 파일 */
    public LoadSample readSample(UUID connectionId) {
        return query(connectionId, target -> {
            LoadCounters counters = counters(target);
            return target.queryForObject(DATABASE, (rs, n) -> new LoadSample(counters,
                    rs.getLong("blks_read"), rs.getLong("blks_hit"), rs.getLong("temp_bytes"),
                    rs.getInt("waiters"), rs.getDouble("longest"),
                    new SessionEnds(rs.getLong("deadlocks"), rs.getLong("sessions_fatal"),
                            rs.getLong("sessions_killed"), rs.getLong("sessions_abandoned"))));
        });
    }

    public LoadCounters read(UUID connectionId) {
        return query(connectionId, LoadCounterReader::counters);
    }

    private static LoadCounters counters(JdbcTemplate target) {
        List<String> schema = target.queryForList(EXTENSION_SCHEMA, String.class);
        if (schema.isEmpty()) {
            throw new DashboardMetricsNotFoundException();
        }
        return target.queryForObject(COUNTERS.formatted(schema.getFirst()), (rs, n) -> new LoadCounters(
                rs.getTimestamp("at").toInstant(), rs.getString("source"),
                rs.getLong("calls"), rs.getDouble("exec_ms"), rs.getLong("commits")));
    }

    private <T> T query(UUID connectionId, Function<JdbcTemplate, T> work) {
        JdbcTemplate target = new JdbcTemplate(dataSources.get(connectionId));
        target.setQueryTimeout(5);
        try {
            return work.apply(target);
        } catch (DataAccessException e) {
            if (NestedExceptionUtils.getMostSpecificCause(e) instanceof SQLException sql
                    && NOT_LOADED.equals(sql.getSQLState())) {
                throw new DashboardMetricsNotFoundException();
            }
            throw new TargetDbUnavailableException();
        }
    }
}
