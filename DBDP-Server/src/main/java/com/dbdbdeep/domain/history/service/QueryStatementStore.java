package com.dbdbdeep.domain.history.service;

import java.sql.Array;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** query_statement 저장과 조회(앱 DB, #159) */
@Component
public class QueryStatementStore {

    /** 저장하는 문장 길이 */
    static final int TEXT_LENGTH = 500;

    /** 쿼리 하나의 문장 정보 */
    public record Statement(long queryId, String query, String fingerprint, String command, List<String> tables,
                            Instant firstSeen, Instant lastSeen) {
    }

    private final JdbcTemplate appDb;

    public QueryStatementStore(JdbcTemplate appDb) {
        this.appDb = appDb;
    }

    /** 새 문장. 이미 있으면 마지막 시각만 늦춘다. 수집하는 사이 연결이 지워졌으면 저장하지 않는다 */
    public void insert(UUID connectionId, List<Statement> statements) {
        if (statements.isEmpty()) {
            return;
        }
        appDb.batchUpdate("""
                insert into query_statement (connection_id, query_id, query, fingerprint, command, tables, first_seen, last_seen)
                select c.id, ?, ?, ?, ?, ?, ?, ? from db_connection c where c.id = ?
                on conflict (connection_id, query_id) do update
                   set last_seen = greatest(query_statement.last_seen, excluded.last_seen)""",
                statements, statements.size(), (ps, s) -> {
                    ps.setLong(1, s.queryId());
                    ps.setString(2, truncate(s.query()));
                    ps.setString(3, s.fingerprint());
                    ps.setString(4, s.command());
                    ps.setArray(5, ps.getConnection().createArrayOf("text", s.tables().toArray()));
                    ps.setTimestamp(6, Timestamp.from(s.firstSeen()));
                    ps.setTimestamp(7, Timestamp.from(s.lastSeen()));
                    ps.setObject(8, connectionId);
                });
    }

    /** 이번 분에 실행된 queryid의 마지막 시각. 행이 있는 queryid를 돌려준다(보관 기간 정리로 지워진 것은 빠진다) */
    public Set<Long> touch(UUID connectionId, Collection<Long> queryIds, Instant at) {
        Set<Long> kept = new HashSet<>();
        if (queryIds.isEmpty()) {
            return kept;
        }
        appDb.query(con -> {
            var ps = con.prepareStatement("""
                    update query_statement set last_seen = greatest(last_seen, ?)
                     where connection_id = ? and query_id = any(?) returning query_id""");
            ps.setTimestamp(1, Timestamp.from(at));
            ps.setObject(2, connectionId);
            ps.setArray(3, con.createArrayOf("bigint", queryIds.toArray()));
            return ps;
        }, rs -> {
            kept.add(rs.getLong(1));
        });
        return kept;
    }

    /** 같은 지문의 queryid(상수로 실행, 바인드로 실행, 바인드 형이 다른 실행) */
    public Set<Long> idsByFingerprint(UUID connectionId, String fingerprint) {
        return new HashSet<>(appDb.queryForList(
                "select query_id from query_statement where connection_id = ? and fingerprint = ?",
                Long.class, connectionId, fingerprint));
    }

    /** queryid → 문장 정보 */
    public Map<Long, Statement> find(UUID connectionId, Collection<Long> queryIds) {
        Map<Long, Statement> found = new HashMap<>();
        if (queryIds.isEmpty()) {
            return found;
        }
        appDb.query(con -> {
            var ps = con.prepareStatement("""
                    select query_id, query, fingerprint, command, tables, first_seen, last_seen
                      from query_statement where connection_id = ? and query_id = any(?)""");
            ps.setObject(1, connectionId);
            ps.setArray(2, con.createArrayOf("bigint", queryIds.toArray()));
            return ps;
        }, rs -> {
            Statement s = statement(rs);
            found.put(s.queryId(), s);
        });
        return found;
    }

    /** 이름 중 하나를 쓰는 문장 중 since 뒤에 본 것(마지막으로 본 순) */
    public List<Statement> using(UUID connectionId, Collection<String> tableNames, Instant since, int limit) {
        return appDb.query(con -> {
            var ps = con.prepareStatement("""
                    select query_id, query, fingerprint, command, tables, first_seen, last_seen
                      from query_statement where connection_id = ? and tables && ? and last_seen >= ?
                     order by last_seen desc limit ?""");
            ps.setObject(1, connectionId);
            ps.setArray(2, con.createArrayOf("text", tableNames.toArray()));
            ps.setTimestamp(3, Timestamp.from(since));
            ps.setInt(4, limit);
            return ps;
        }, (rs, n) -> statement(rs));
    }

    public int deleteBefore(Instant before) {
        return appDb.update("delete from query_statement where last_seen < ?", Timestamp.from(before));
    }

    private static Statement statement(java.sql.ResultSet rs) throws java.sql.SQLException {
        Array tables = rs.getArray("tables");
        List<String> names = tables == null ? List.of() : List.of((String[]) tables.getArray());
        return new Statement(rs.getLong("query_id"), rs.getString("query"), rs.getString("fingerprint"),
                rs.getString("command"), names, rs.getTimestamp("first_seen").toInstant(),
                rs.getTimestamp("last_seen").toInstant());
    }

    private static String truncate(String text) {
        return text.length() > TEXT_LENGTH ? text.substring(0, TEXT_LENGTH) : text;
    }
}
