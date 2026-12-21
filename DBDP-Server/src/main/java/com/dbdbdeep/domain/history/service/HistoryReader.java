package com.dbdbdeep.domain.history.service;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** 이력 조회(#159)가 앱 DB에서 읽는 행. 계산은 HistoryQueryService가 한다 */
@Component
public class HistoryReader {

    /** 한 번에 읽는 락 대기 표본 상한(최근 것부터) */
    static final int LOCK_ROWS = 20_000;

    /** 한 분의 쿼리 실행(같은 문장의 queryid·사용자 합계) */
    public record ExecutionRow(Instant at, long calls, double execMs, long blksRead, long blksHit) {
    }

    /** 락 대기 표본 한 행 */
    public record LockRow(Instant at, int pid, String username, Long queryId, String lockType, String lockMode,
                          String relation, double waitMs, String blockers) {
    }

    /** 테이블 하나(이름은 마지막으로 본 것) */
    public record TableRef(long relid, String schema, String table) {
        public String name() {
            return schema + "." + table;
        }
    }

    /** table_sample 한 행 */
    public record TableRow(Instant at, String source, long seqScan, long idxScan, long inserted, long updated,
                           long deleted, long deadTuples, long modifiedSinceAnalyze, Instant analyzedAt, long sizeBytes) {
    }

    /** 구간 안 기록된 호출 합계 */
    public record Recorded(long calls, double execMs) {
    }

    private final JdbcTemplate appDb;

    public HistoryReader(JdbcTemplate appDb) {
        this.appDb = appDb;
    }

    public boolean connectionExists(UUID connectionId) {
        return Boolean.TRUE.equals(appDb.queryForObject("select exists(select 1 from db_connection where id = ?)",
                Boolean.class, connectionId));
    }

    /** 1분 수집이 돈 분 수(합계 행은 수집할 때마다 남는다) */
    public int sampledMinutes(UUID connectionId, Instant from, Instant to) {
        Integer n = appDb.queryForObject("""
                select count(distinct sampled_at) from query_sample
                 where connection_id = ? and query_id = 0 and sampled_at >= ? and sampled_at < ?""",
                Integer.class, connectionId, Timestamp.from(from), Timestamp.from(to));
        return n == null ? 0 : n;
    }

    /** 관심 쿼리로 등록된 같은 지문의 queryid와 처음 등록한 시각 */
    public Map<Long, Instant> watched(UUID connectionId, String fingerprint) {
        Map<Long, Instant> found = new HashMap<>();
        appDb.query("select query_id, created_at from watched_query where connection_id = ? and fingerprint = ?",
                rs -> {
                    found.put(rs.getLong("query_id"), rs.getTimestamp("created_at").toInstant());
                }, connectionId, fingerprint);
        return found;
    }

    /** 같은 문장의 분별 실행(사용자 합계) */
    public List<ExecutionRow> executions(UUID connectionId, Collection<Long> queryIds, Instant from, Instant to) {
        return appDb.query(con -> {
            var ps = con.prepareStatement("""
                    select sampled_at, sum(calls)::bigint as calls, sum(exec_ms)::float8 as exec_ms,
                           sum(blks_read)::bigint as blks_read, sum(blks_hit)::bigint as blks_hit
                      from query_sample where connection_id = ? and query_id = any(?) and sampled_at >= ? and sampled_at < ?
                     group by sampled_at order by sampled_at""");
            ps.setObject(1, connectionId);
            ps.setArray(2, con.createArrayOf("bigint", queryIds.toArray()));
            ps.setTimestamp(3, Timestamp.from(from));
            ps.setTimestamp(4, Timestamp.from(to));
            return ps;
        }, (rs, n) -> new ExecutionRow(rs.getTimestamp("sampled_at").toInstant(), rs.getLong("calls"),
                rs.getDouble("exec_ms"), rs.getLong("blks_read"), rs.getLong("blks_hit")));
    }

    /** queryid별 구간 호출 합계(기록된 분만) */
    public Map<Long, Recorded> recorded(UUID connectionId, Collection<Long> queryIds, Instant from, Instant to) {
        Map<Long, Recorded> found = new HashMap<>();
        if (queryIds.isEmpty()) {
            return found;
        }
        appDb.query(con -> {
            var ps = con.prepareStatement("""
                    select query_id, sum(calls)::bigint as calls, sum(exec_ms)::float8 as exec_ms
                      from query_sample where connection_id = ? and query_id = any(?) and sampled_at >= ? and sampled_at < ?
                     group by query_id""");
            ps.setObject(1, connectionId);
            ps.setArray(2, con.createArrayOf("bigint", queryIds.toArray()));
            ps.setTimestamp(3, Timestamp.from(from));
            ps.setTimestamp(4, Timestamp.from(to));
            return ps;
        }, rs -> {
            found.put(rs.getLong("query_id"), new Recorded(rs.getLong("calls"), rs.getDouble("exec_ms")));
        });
        return found;
    }

    /** query_sample에 남은 최근 문장(쿼리 문장 목록에 없을 때) */
    public String sampleText(UUID connectionId, Collection<Long> queryIds) {
        List<String> texts = appDb.query(con -> {
            var ps = con.prepareStatement("""
                    select query from query_sample where connection_id = ? and query_id = any(?) and query is not null
                     order by sampled_at desc limit 1""");
            ps.setObject(1, connectionId);
            ps.setArray(2, con.createArrayOf("bigint", queryIds.toArray()));
            return ps;
        }, (rs, n) -> rs.getString(1));
        return texts.isEmpty() ? null : texts.getFirst();
    }

    /** 이 queryid들이 기다린 락 대기 표본 */
    public List<LockRow> waitsOf(UUID connectionId, Collection<Long> queryIds, Instant from, Instant to) {
        return locks(connectionId, from, to, "query_id = any(?)",
                (con, ps, i) -> ps.setArray(i, con.createArrayOf("bigint", queryIds.toArray())));
    }

    /** 막은 세션의 쿼리가 이 queryid들인 락 대기 표본(이 쿼리가 막은 대기) */
    public List<LockRow> blockedBy(UUID connectionId, Collection<Long> queryIds, Instant from, Instant to) {
        return locks(connectionId, from, to,
                "exists (select 1 from jsonb_array_elements(blockers) b where b ->> 'queryId' = any(?))",
                (con, ps, i) -> ps.setArray(i, con.createArrayOf("text",
                        queryIds.stream().map(String::valueOf).toArray())));
    }

    /** 이 테이블(schema.table)의 락 대기 표본 */
    public List<LockRow> waitsOn(UUID connectionId, String relation, Instant from, Instant to) {
        return locks(connectionId, from, to, "relation = ?", (con, ps, i) -> ps.setString(i, relation));
    }

    /** 이름이 맞는 테이블(7일 안에 수집된 것). 이름은 마지막으로 본 것 */
    public List<TableRef> tables(UUID connectionId, Collection<String> tableNames, Instant since) {
        if (tableNames.isEmpty()) {
            return List.of();
        }
        return appDb.query(con -> {
            var ps = con.prepareStatement("""
                    select distinct on (relid) relid, schema_name, table_name from table_sample
                     where connection_id = ? and sampled_at >= ? and table_name = any(?)
                     order by relid, sampled_at desc""");
            ps.setObject(1, connectionId);
            ps.setTimestamp(2, Timestamp.from(since));
            ps.setArray(3, con.createArrayOf("text", tableNames.toArray()));
            return ps;
        }, (rs, n) -> new TableRef(rs.getLong("relid"), rs.getString("schema_name"), rs.getString("table_name")));
    }

    /** 테이블 하나의 수집 행(시각 순) */
    public List<TableRow> tableRows(UUID connectionId, long relid, Instant from, Instant to) {
        return appDb.query("""
                select sampled_at, source, seq_scan, idx_scan, n_tup_ins, n_tup_upd, n_tup_del, n_dead_tup,
                       n_mod_since_analyze, analyzed_at, size_bytes
                  from table_sample where connection_id = ? and relid = ? and sampled_at >= ? and sampled_at <= ?
                 order by sampled_at""",
                (rs, n) -> new TableRow(rs.getTimestamp("sampled_at").toInstant(), rs.getString("source"),
                        rs.getLong("seq_scan"), rs.getLong("idx_scan"), rs.getLong("n_tup_ins"), rs.getLong("n_tup_upd"),
                        rs.getLong("n_tup_del"), rs.getLong("n_dead_tup"), rs.getLong("n_mod_since_analyze"),
                        rs.getTimestamp("analyzed_at") == null ? null : rs.getTimestamp("analyzed_at").toInstant(),
                        rs.getLong("size_bytes")),
                connectionId, relid, Timestamp.from(from), Timestamp.from(to));
    }

    @FunctionalInterface
    private interface Binder {
        void bind(java.sql.Connection con, java.sql.PreparedStatement ps, int index) throws java.sql.SQLException;
    }

    /** 최근 표본부터 LOCK_ROWS개까지. 넘으면 잘린다(호출하는 쪽이 개수로 안다) */
    private List<LockRow> locks(UUID connectionId, Instant from, Instant to, String condition, Binder binder) {
        List<LockRow> rows = new ArrayList<>(appDb.query(con -> {
            var ps = con.prepareStatement("""
                    select sampled_at, pid, username, query_id, lock_type, lock_mode, relation, wait_ms, blockers::text as blockers
                      from lock_wait_sample where connection_id = ? and sampled_at >= ? and sampled_at < ? and %s
                     order by sampled_at desc limit %d""".formatted(condition, LOCK_ROWS));
            ps.setObject(1, connectionId);
            ps.setTimestamp(2, Timestamp.from(from));
            ps.setTimestamp(3, Timestamp.from(to));
            binder.bind(con, ps, 4);
            return ps;
        }, (rs, n) -> new LockRow(rs.getTimestamp("sampled_at").toInstant(), rs.getInt("pid"), rs.getString("username"),
                (Long) rs.getObject("query_id"), rs.getString("lock_type"), rs.getString("lock_mode"),
                rs.getString("relation"), rs.getDouble("wait_ms"), rs.getString("blockers"))));
        return rows;
    }
}
