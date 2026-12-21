package com.dbdbdeep.domain.history.service;

import com.dbdbdeep.domain.history.service.LockWaitReader.LockWait;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** lock_wait_sample 저장(앱 DB) */
@Component
public class LockWaitStore {

    private final JdbcTemplate appDb;

    public LockWaitStore(JdbcTemplate appDb) {
        this.appDb = appDb;
    }

    /** 수집하는 사이 연결이 지워졌으면 저장하지 않는다 */
    public void save(UUID connectionId, List<LockWait> waits) {
        if (waits.isEmpty()) {
            return;
        }
        appDb.batchUpdate("""
                insert into lock_wait_sample (connection_id, sampled_at, pid, username, query_id, lock_type, lock_mode,
                                              relation, wait_ms, blockers)
                select c.id, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb from db_connection c where c.id = ?
                on conflict do nothing""",
                waits.stream().map(w -> new Object[] {Timestamp.from(w.at()), w.pid(), w.username(), w.queryId(),
                        w.lockType(), w.lockMode(), w.relation(), w.waitMs(), w.blockers(), connectionId}).toList());
    }

    public int deleteBefore(Instant before) {
        return appDb.update("delete from lock_wait_sample where sampled_at < ?", Timestamp.from(before));
    }
}
