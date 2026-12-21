package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.dashboard.exception.TargetDbUnavailableException;
import com.dbdbdeep.domain.dashboard.service.CurrentSessions.Blocked;
import com.dbdbdeep.domain.dashboard.service.CurrentSessions.Idle;
import com.dbdbdeep.domain.dashboard.service.CurrentSessions.Running;
import java.util.UUID;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 대상 DB의 지금 세션 읽기. 다른 계정의 세션까지 보려면 접속 계정에 pg_read_all_stats가 있어야 한다.
 * 권한이 없으면 다른 계정의 세션은 빠진다.
 */
@Component
public class CurrentSessionReader {

    static final double SLOW_SECONDS = 1;

    private static final String SLOW = """
            select pid, coalesce(usename, 'autovacuum') as usr, nullif(application_name, '') as app,
                   backend_type <> 'client backend' as maintenance, wait_event_type,
                   extract(epoch from clock_timestamp() - query_start)::float8 as seconds, query,
                   octet_length(query) >= pg_size_bytes(current_setting('track_activity_query_size')) - 1 as truncated
              from pg_stat_activity
             where datname = current_database() and pid <> pg_backend_pid() and state = 'active'
               and backend_type in ('client backend', 'autovacuum worker')
               and clock_timestamp() - query_start >= make_interval(secs => ?)
             order by query_start""";

    /** 행 잠금을 기다리면 relation이 비므로, 기다리는 세션이 쥔 tuple 락의 테이블을 쓴다 */
    private static final String BLOCKED = """
            select w.pid, coalesce(w.usename, 'autovacuum') as usr, nullif(w.application_name, '') as app,
                   w.state as state,
                   extract(epoch from clock_timestamp() - coalesce(l.waitstart, w.state_change))::float8 as wait_seconds,
                   coalesce(c.relname, '-') as relname, b.pid as blocker_pid, h.usename as blocker_user,
                   nullif(h.application_name, '') as blocker_app, h.state as blocker_state,
                   coalesce(extract(epoch from clock_timestamp() - h.xact_start), 0)::float8 as blocker_seconds
              from pg_stat_activity w
              cross join lateral (select distinct unnest(pg_blocking_pids(w.pid)) as pid) b
              left join pg_stat_activity h on h.pid = b.pid
              left join lateral (select waitstart, relation from pg_locks where pid = w.pid and not granted limit 1) l on true
              left join lateral (select relation from pg_locks where pid = w.pid and granted and locktype = 'tuple' limit 1) t on true
              left join pg_class c on c.oid = coalesce(l.relation, t.relation)
             where w.datname = current_database() and w.wait_event_type = 'Lock' and b.pid <> 0
             order by wait_seconds desc
             limit 50""";

    private static final String IDLE = """
            select pid, coalesce(nullif(application_name, ''), usename) as usr,
                   extract(epoch from clock_timestamp() - xact_start)::float8 as seconds
              from pg_stat_activity
             where datname = current_database() and state = 'idle in transaction'
             order by xact_start""";

    private final TargetDataSourceRegistry dataSources;

    public CurrentSessionReader(TargetDataSourceRegistry dataSources) {
        this.dataSources = dataSources;
    }

    public CurrentSessions read(UUID connectionId) {
        // null이면 설정 파일의 기본 대상 DB(자동 감지가 로컬 단일 DB를 볼 때, #265)
        JdbcTemplate target = new JdbcTemplate(dataSources.resolve(connectionId));
        target.setQueryTimeout(5);
        try {
            return new CurrentSessions(
                    target.queryForObject("select current_database()", String.class),
                    target.query(SLOW, (rs, n) -> new Running(rs.getInt("pid"), rs.getString("usr"),
                            rs.getString("app"), rs.getBoolean("maintenance"), rs.getString("wait_event_type"), rs.getDouble("seconds"),
                            rs.getString("query"), rs.getBoolean("truncated")), SLOW_SECONDS),
                    target.query(BLOCKED, (rs, n) -> new Blocked(rs.getInt("pid"), rs.getString("usr"),
                            rs.getString("app"), rs.getString("state"), rs.getDouble("wait_seconds"), rs.getString("relname"),
                            rs.getInt("blocker_pid"), rs.getString("blocker_user"), rs.getString("blocker_app"),
                            rs.getString("blocker_state"), rs.getDouble("blocker_seconds"))),
                    target.query(IDLE, (rs, n) -> new Idle(rs.getInt("pid"), rs.getString("usr"),
                            rs.getDouble("seconds"))));
        } catch (DataAccessException e) {
            throw new TargetDbUnavailableException();
        }
    }
}
