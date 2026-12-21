package com.dbdbdeep.domain.dashboard.service;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** load_sample 저장과 조회(앱 DB) */
@Component
public class LoadSampleStore {

    private final JdbcTemplate appDb;

    public LoadSampleStore(JdbcTemplate appDb) {
        this.appDb = appDb;
    }

    public void save(UUID connectionId, LoadSample s) {
        // 수집하는 사이 연결이 지워졌으면 저장하지 않는다
        appDb.update("""
                insert into load_sample (connection_id, sampled_at, source, calls, exec_ms, commits, blks_read, blks_hit, temp_bytes,
                                         lock_waiters, lock_wait_seconds, deadlocks, sessions_fatal, sessions_killed, sessions_abandoned)
                select c.id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? from db_connection c where c.id = ?
                on conflict do nothing""",
                Timestamp.from(s.counters().at()), s.counters().source(), s.counters().calls(), s.counters().execMs(),
                s.counters().commits(), s.blksRead(), s.blksHit(), s.tempBytes(), s.lockWaiters(), s.lockWaitSeconds(),
                s.ends().deadlocks(), s.ends().fatal(), s.ends().killed(), s.ends().abandoned(),
                connectionId);
    }

    /** 시각 순 */
    public List<LoadSample> since(UUID connectionId, Instant from) {
        return appDb.query("""
                select sampled_at, source, calls, exec_ms, commits, blks_read, blks_hit, temp_bytes, lock_waiters, lock_wait_seconds,
                       deadlocks, sessions_fatal, sessions_killed, sessions_abandoned
                  from load_sample where connection_id = ? and sampled_at >= ? order by sampled_at""",
                (rs, n) -> new LoadSample(
                        new LoadCounters(rs.getTimestamp("sampled_at").toInstant(), rs.getString("source"),
                                rs.getLong("calls"), rs.getDouble("exec_ms"), rs.getLong("commits")),
                        rs.getLong("blks_read"), rs.getLong("blks_hit"), rs.getLong("temp_bytes"),
                        rs.getInt("lock_waiters"), rs.getDouble("lock_wait_seconds"),
                        new SessionEnds(rs.getLong("deadlocks"), rs.getLong("sessions_fatal"),
                                rs.getLong("sessions_killed"), rs.getLong("sessions_abandoned"))),
                connectionId, Timestamp.from(from));
    }

    public int deleteBefore(Instant before) {
        return appDb.update("delete from load_sample where sampled_at < ?", Timestamp.from(before));
    }
}
