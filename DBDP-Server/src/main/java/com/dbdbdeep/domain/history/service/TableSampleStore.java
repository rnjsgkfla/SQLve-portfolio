package com.dbdbdeep.domain.history.service;

import com.dbdbdeep.domain.history.service.TableCounterReader.TableCounter;
import com.dbdbdeep.domain.history.service.TableCounterReader.Values;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** table_sample 저장(앱 DB) */
@Component
public class TableSampleStore {

    private final JdbcTemplate appDb;

    public TableSampleStore(JdbcTemplate appDb) {
        this.appDb = appDb;
    }

    /** 수집하는 사이 연결이 지워졌으면 저장하지 않는다 */
    public void save(UUID connectionId, List<TableCounter> tables) {
        if (tables.isEmpty()) {
            return;
        }
        appDb.batchUpdate("""
                insert into table_sample (connection_id, sampled_at, source, relid, schema_name, table_name, seq_scan, idx_scan,
                                          n_tup_ins, n_tup_upd, n_tup_del, n_dead_tup, n_mod_since_analyze, analyzed_at, size_bytes)
                select c.id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? from db_connection c where c.id = ?
                on conflict do nothing""",
                tables.stream().map(t -> {
                    Values v = t.values();
                    return new Object[] {Timestamp.from(t.at()), t.source(), t.relid(), t.schema(), t.table(), v.seqScan(),
                            v.idxScan(), v.inserted(), v.updated(), v.deleted(), v.deadTuples(), v.modifiedSinceAnalyze(),
                            v.analyzedAt() == null ? null : Timestamp.from(v.analyzedAt()), v.sizeBytes(), connectionId};
                }).toList());
    }

    public int deleteBefore(Instant before) {
        return appDb.update("delete from table_sample where sampled_at < ?", Timestamp.from(before));
    }
}
