package com.dbdbdeep.domain.dashboard.service;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** query_example 저장과 조회(앱 DB, #136). 쿼리마다 가장 최근에 잡은 실제 문장 1건 */
@Component
public class QueryExampleStore {

    private final JdbcTemplate appDb;

    public QueryExampleStore(JdbcTemplate appDb) {
        this.appDb = appDb;
    }

    public void save(UUID connectionId, Instant at, Map<Long, String> examples) {
        examples.forEach((queryId, sql) -> appDb.update("""
                insert into query_example (connection_id, query_id, sql_text, captured_at)
                select c.id, ?, ?, ? from db_connection c where c.id = ?
                on conflict (connection_id, query_id) do update set sql_text = excluded.sql_text, captured_at = excluded.captured_at""",
                queryId, sql, Timestamp.from(at), connectionId));
    }

    /** 이 연결의 쿼리별 예시 */
    public Map<Long, String> find(UUID connectionId) {
        Map<Long, String> examples = new HashMap<>();
        appDb.query("select query_id, sql_text from query_example where connection_id = ?",
                rs -> {
                    examples.put(rs.getLong("query_id"), rs.getString("sql_text"));
                }, connectionId);
        return examples;
    }

    public int deleteBefore(Instant before) {
        return appDb.update("delete from query_example where captured_at < ?", Timestamp.from(before));
    }
}
