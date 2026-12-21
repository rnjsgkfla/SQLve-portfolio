package com.dbdbdeep.domain.dashboard.service;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** query_sample 저장과 조회(앱 DB) */
@Component
public class QuerySampleStore {

    private final JdbcTemplate appDb;

    public QuerySampleStore(JdbcTemplate appDb) {
        this.appDb = appDb;
    }

    public void save(UUID connectionId, List<QueryDelta> deltas) {
        for (QueryDelta d : deltas) {
            // 수집하는 사이 연결이 지워졌으면 저장하지 않는다
            appDb.update("""
                    insert into query_sample (connection_id, sampled_at, query_id, username, query, calls, exec_ms, blks_read, blks_hit)
                    select c.id, ?, ?, ?, ?, ?, ?, ?, ? from db_connection c where c.id = ?
                    on conflict do nothing""",
                    Timestamp.from(d.at()), d.queryId(), d.username(), d.query(), d.calls(), d.execMs(), d.blksRead(), d.blksHit(),
                    connectionId);
        }
    }

    public List<QueryDelta> between(UUID connectionId, Instant from, Instant to) {
        return appDb.query("""
                select sampled_at, query_id, username, query, calls, exec_ms, blks_read, blks_hit
                  from query_sample where connection_id = ? and sampled_at >= ? and sampled_at < ? order by sampled_at""",
                (rs, n) -> new QueryDelta(rs.getTimestamp("sampled_at").toInstant(), rs.getLong("query_id"),
                        rs.getString("username"), rs.getString("query"), rs.getLong("calls"), rs.getDouble("exec_ms"),
                        rs.getLong("blks_read"), rs.getLong("blks_hit")),
                connectionId, Timestamp.from(from), Timestamp.from(to));
    }

    public int deleteBefore(Instant before) {
        return appDb.update("delete from query_sample where sampled_at < ?", Timestamp.from(before));
    }
}
