package com.dbdbdeep.domain.dashboard.service;

import com.dbdbdeep.domain.dashboard.service.CurrentSessions.Running;
import com.dbdbdeep.global.sql.SqlMasker;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/** 세션 스냅샷(#178) 저장·조회. 문장은 저장 전에 상수를 가리고 앞 500자로 자른다 */
@Component
public class SessionSnapshotStore {

    static final int QUERY_LIMIT = 500;

    private final JdbcTemplate appDb;
    private final JsonMapper jsonMapper;

    public SessionSnapshotStore(JdbcTemplate appDb, JsonMapper jsonMapper) {
        this.appDb = appDb;
        this.jsonMapper = jsonMapper;
    }

    public record Snapshot(Instant sampledAt, CurrentSessions sessions) {
    }

    public void save(UUID connectionId, Instant at, CurrentSessions now) {
        List<Running> slow = now.slow().stream().map(r -> new Running(r.pid(), r.user(), r.app(), r.maintenance(),
                r.waitEventType(), r.seconds(), shorten(r.query()), r.truncated())).toList();
        CurrentSessions masked = new CurrentSessions(now.database(), slow, now.blocked(), now.idle());
        // 수집하는 사이 연결이 지워졌으면 저장하지 않는다
        appDb.update("""
                insert into session_snapshot (connection_id, sampled_at, sessions_json)
                select ?, ?, ?::jsonb where exists (select 1 from db_connection where id = ?)""",
                connectionId, Timestamp.from(at), jsonMapper.writeValueAsString(masked), connectionId);
    }

    /** at에서 window 안의 가장 가까운 스냅샷 */
    public Optional<Snapshot> nearest(UUID connectionId, Instant at, Duration window) {
        return appDb.query("""
                select sampled_at, sessions_json::text as body from session_snapshot
                 where connection_id = ? and sampled_at between ? and ?
                 order by abs(extract(epoch from sampled_at - ?)) limit 1""",
                (rs, n) -> new Snapshot(rs.getTimestamp("sampled_at").toInstant(),
                        jsonMapper.readValue(rs.getString("body"), CurrentSessions.class)),
                connectionId, Timestamp.from(at.minus(window)), Timestamp.from(at.plus(window)), Timestamp.from(at))
                .stream().findFirst();
    }

    public int deleteBefore(Instant before) {
        return appDb.update("delete from session_snapshot where sampled_at < ?", Timestamp.from(before));
    }

    static String shorten(String query) {
        if (query == null) {
            return null;
        }
        String masked = SqlMasker.sql(query);
        return masked.length() > QUERY_LIMIT ? masked.substring(0, QUERY_LIMIT) : masked;
    }
}
