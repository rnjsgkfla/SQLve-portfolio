package com.dbdbdeep.domain.history.service;

import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.dashboard.exception.TargetDbUnavailableException;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** 테이블별 누적 카운터(pg_stat_user_tables, #126). 활동이 많은 순으로 상한까지만 읽는다 */
@Component
public class TableCounterReader {

    /** 연결당 읽는 테이블 상한(활동이 많은 순). 값이 바뀐 테이블만 저장한다(TableSampler) */
    static final int LIMIT = 300;

    // 크기는 pg_relation_size 대신 relpages를 쓴다. pg_relation_size는 테이블 락을 잡아 ALTER TABLE 뒤에서 기다릴 수 있다
    static final String TABLES = """
            select statement_timestamp() as at,
                   pg_postmaster_start_time()::text || '/' || (select datid::text || '/' || coalesce(stats_reset::text, '')
                       from pg_stat_database where datname = current_database()) as source,
                   s.relid, s.schemaname, s.relname, s.seq_scan, coalesce(s.idx_scan, 0) as idx_scan, s.n_tup_ins, s.n_tup_upd,
                   s.n_tup_del, s.n_dead_tup, s.n_mod_since_analyze, greatest(s.last_analyze, s.last_autoanalyze) as analyzed_at,
                   c.relpages::bigint * current_setting('block_size')::bigint as size_bytes
              from pg_stat_user_tables s
              join pg_class c on c.oid = s.relid
             order by s.seq_scan + coalesce(s.idx_scan, 0) + s.n_tup_ins + s.n_tup_upd + s.n_tup_del desc, s.schemaname, s.relname
             limit %d""".formatted(LIMIT);

    private final TargetDataSourceRegistry dataSources;

    public TableCounterReader(TargetDataSourceRegistry dataSources) {
        this.dataSources = dataSources;
    }

    public List<TableCounter> read(UUID connectionId) {
        JdbcTemplate target = new JdbcTemplate(dataSources.get(connectionId));
        target.setQueryTimeout(5);
        try {
            return read(target);
        } catch (DataAccessException e) {
            throw new TargetDbUnavailableException();
        }
    }

    public static List<TableCounter> read(JdbcTemplate target) {
        return target.query(TABLES, (rs, n) -> {
            java.sql.Timestamp analyzed = rs.getTimestamp("analyzed_at");
            return new TableCounter(rs.getTimestamp("at").toInstant(), rs.getString("source"), rs.getLong("relid"),
                    rs.getString("schemaname"), rs.getString("relname"), new Values(rs.getLong("seq_scan"),
                    rs.getLong("idx_scan"), rs.getLong("n_tup_ins"), rs.getLong("n_tup_upd"), rs.getLong("n_tup_del"),
                    rs.getLong("n_dead_tup"), rs.getLong("n_mod_since_analyze"),
                    analyzed == null ? null : analyzed.toInstant(), rs.getLong("size_bytes")));
        });
    }

    /** 테이블 하나의 한 시각 값 */
    public record TableCounter(Instant at, String source, long relid, String schema, String table, Values values) {
    }

    /**
     * seqScan~deleted는 누적값, 나머지는 그 시각 값. 직전과 같은지 비교하는 단위다
     *
     * @param analyzedAt 마지막 ANALYZE(자동 포함). 한 번도 안 했으면 null
     * @param sizeBytes  relpages × block_size(마지막 VACUUM·ANALYZE 기준 추정치)
     */
    public record Values(long seqScan, long idxScan, long inserted, long updated, long deleted, long deadTuples,
                         long modifiedSinceAnalyze, Instant analyzedAt, long sizeBytes) {
    }
}
