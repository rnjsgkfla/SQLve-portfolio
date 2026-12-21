package com.dbdbdeep.domain.report.service;

import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** 보고서 쿼리 원문 저장본(#217, report_query_sql). 한 번 저장하면 바꾸지 않는다 */
@Component
public class ReportQuerySqlStore {

    public record Stored(String sql, String kind) {
    }

    private final JdbcTemplate appDb;

    public ReportQuerySqlStore(JdbcTemplate appDb) {
        this.appDb = appDb;
    }

    public Map<Long, Stored> find(UUID reportId) {
        Map<Long, Stored> found = new HashMap<>();
        appDb.query("select query_id, sql, sql_kind from report_query_sql where report_id = ?",
                rs -> {
                    found.put(rs.getLong(1), new Stored(rs.getString(2), rs.getString(3)));
                }, reportId);
        return found;
    }

    public void save(UUID reportId, Map<Long, Stored> sqls) {
        sqls.forEach((queryId, s) -> appDb.update("""
                insert into report_query_sql (report_id, query_id, sql, sql_kind) values (?, ?, ?, ?)
                on conflict (report_id, query_id) do nothing""", reportId, queryId, s.sql(), s.kind()));
    }
}
