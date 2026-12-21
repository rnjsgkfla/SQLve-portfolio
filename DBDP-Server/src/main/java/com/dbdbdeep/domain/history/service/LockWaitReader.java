package com.dbdbdeep.domain.history.service;

import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.dashboard.exception.TargetDbUnavailableException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 지금 락을 기다리는 세션과 막은 세션(#126). SQL 문장은 읽지 않고 query_id만 읽는다.
 *
 * <p>대기 시간과 제외 대상은 CurrentSessionReader·LoadCounterReader와 같은 기준이다: pg_locks.waitstart부터 재고,
 * advisory(앱이 일부러 거는 락)와 extend(테이블 확장)는 뺀다. 행 잠금은 기다리는 락이 transactionid라 테이블이 없으므로
 * 같은 세션이 잡은 tuple 잠금에서 찾는다. 다른 계정의 query_id는 pg_read_all_stats가 있어야 보인다.
 */
@Component
public class LockWaitReader {

    /** 한 번에 저장하는 대기 세션 상한(오래 기다린 순) */
    static final int LIMIT = 100;
    /**
     * 막은 세션을 찾는 대기 세션 상한(오래 기다린 순). pg_blocking_pids는 부를 때마다 락 관리자 공유 상태를 잠깐 독점해서,
     * 락 경합이 심할 때 100번씩 부르지 않게 한다. 나머지 세션의 blockers는 null이다
     */
    static final int BLOCKERS_LIMIT = 20;

    // sampled_at은 한 번 수집한 행이 모두 같게 statement_timestamp(), 대기 시간만 clock_timestamp()로 잰다
    static final String WAITS = """
            with waits as (
                select w.pid, w.usename, w.query_id, l.locktype, l.mode,
                       n.nspname || '.' || c.relname as relation,
                       (extract(epoch from clock_timestamp() - coalesce(l.waitstart, w.state_change)) * 1000)::float8 as wait_ms
                  from pg_stat_activity w
                  join lateral (select locktype, mode, relation, waitstart from pg_locks
                                 where pid = w.pid and not granted and locktype not in ('advisory', 'extend') limit 1) l on true
                  left join lateral (select relation from pg_locks where pid = w.pid and granted and locktype = 'tuple' limit 1) t on true
                  left join pg_class c on c.oid = coalesce(l.relation, t.relation)
                  left join pg_namespace n on n.oid = c.relnamespace
                 where w.datname = current_database()
                 order by wait_ms desc
                 limit %d),
            ranked as (select waits.*, row_number() over (order by wait_ms desc) as rank from waits)
            select statement_timestamp() as at, r.pid, r.usename, r.query_id, r.locktype, r.mode, r.relation, r.wait_ms,
                   case when r.rank <= %d then
                       coalesce((select jsonb_agg(jsonb_build_object(
                                         'pid', h.pid, 'queryId', h.query_id::text, 'username', h.usename, 'state', h.state,
                                         'xactMs', round(extract(epoch from clock_timestamp() - h.xact_start) * 1000)) order by h.pid)
                                   from pg_stat_activity h where h.pid = any(pg_blocking_pids(r.pid))), '[]'::jsonb)::text
                   end as blockers
              from ranked r
             order by r.rank""".formatted(LIMIT, BLOCKERS_LIMIT);

    private final TargetDataSourceRegistry dataSources;

    public LockWaitReader(TargetDataSourceRegistry dataSources) {
        this.dataSources = dataSources;
    }

    public List<LockWait> read(UUID connectionId) {
        JdbcTemplate target = new JdbcTemplate(dataSources.get(connectionId));
        target.setQueryTimeout(5);
        try {
            return read(target);
        } catch (DataAccessException e) {
            throw new TargetDbUnavailableException();
        }
    }

    public static List<LockWait> read(JdbcTemplate target) {
        return target.query(WAITS, (rs, n) -> new LockWait(rs.getTimestamp("at").toInstant(), rs.getInt("pid"),
                rs.getString("usename"), (Long) rs.getObject("query_id"), rs.getString("locktype"), rs.getString("mode"),
                rs.getString("relation"), rs.getDouble("wait_ms"), rs.getString("blockers")));
    }

    /**
     * @param queryId  기다리는 쿼리. compute_query_id가 꺼져 있거나 권한이 없으면 null
     * @param blockers 막은 세션 JSON 배열 [{pid, queryId, username, state, xactMs}]. 오래 기다린 상위 {@value #BLOCKERS_LIMIT}개
     *                 밖이면 null. queryId는 막은 세션의 마지막 쿼리다(idle in transaction이면 락을 잡은 문장이 아닐 수 있다)
     */
    public record LockWait(Instant at, int pid, String username, Long queryId, String lockType, String lockMode,
                           String relation, double waitMs, String blockers) {
    }
}
