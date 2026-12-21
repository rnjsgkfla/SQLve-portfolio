package com.dbdbdeep.domain.history.service;

import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** watched_query 저장과 조회(앱 DB). 여기 있는 쿼리는 상위 10개 밖이어도 query_sample에 매분 남는다(#126) */
@Component
public class WatchedQueryStore {

    /** 연결당 관심 쿼리 상한. 넘으면 만료가 가까운 것부터 수집에서 빠진다 */
    static final int LIMIT = 200;

    private final JdbcTemplate appDb;

    public WatchedQueryStore(JdbcTemplate appDb) {
        this.appDb = appDb;
    }

    /**
     * 이미 있으면 만료만 늦춘다. 같은 지문으로 이미 찾은 다른 queryid(바인드 실행)도 같이 늦춘다. 연결이 지워졌으면 저장하지 않는다
     */
    public void watch(UUID connectionId, long queryId, String fingerprint, String reason, Duration keep) {
        Timestamp expires = Timestamp.from(Instant.now().plus(keep));
        appDb.update("""
                insert into watched_query (connection_id, query_id, fingerprint, reason, expires_at)
                select c.id, ?, ?, ?, ? from db_connection c where c.id = ?
                on conflict (connection_id, query_id) do update
                   set expires_at = greatest(watched_query.expires_at, excluded.expires_at),
                       fingerprint = excluded.fingerprint""",
                queryId, fingerprint, reason, expires, connectionId);
        appDb.update("""
                update watched_query set expires_at = greatest(expires_at, ?)
                 where connection_id = ? and fingerprint = ? and query_id <> ?""",
                expires, connectionId, fingerprint, queryId);
    }

    /** 수집 중 문장 지문으로 찾은 queryid를 같은 관심 쿼리로 더한다. 만료·사유는 그 지문의 기존 행을 따른다 */
    public void adopt(UUID connectionId, long queryId, String fingerprint) {
        appDb.update("""
                insert into watched_query (connection_id, query_id, fingerprint, reason, expires_at)
                select connection_id, ?, fingerprint, min(reason), max(expires_at) from watched_query
                 where connection_id = ? and fingerprint = ? and expires_at > now()
                 group by connection_id, fingerprint
                on conflict (connection_id, query_id) do nothing""",
                queryId, connectionId, fingerprint);
    }

    public Set<Long> ids(UUID connectionId) {
        return new HashSet<>(appDb.queryForList("""
                select query_id from watched_query where connection_id = ? and expires_at > now()
                 order by expires_at desc limit ?""", Long.class, connectionId, LIMIT));
    }

    /** 지문 → 그 지문으로 이미 등록된 queryid 수(만료 전). 수집이 바인드 실행을 찾는 데 쓴다 */
    public Map<String, Integer> fingerprints(UUID connectionId) {
        Map<String, Integer> found = new HashMap<>();
        appDb.query("""
                select fingerprint, count(*) as n from watched_query where connection_id = ? and expires_at > now()
                 group by fingerprint order by max(expires_at) desc limit ?""",
                rs -> {
                    found.put(rs.getString("fingerprint"), rs.getInt("n"));
                }, connectionId, LIMIT);
        return found;
    }

    public int deleteExpired() {
        return appDb.update("delete from watched_query where expires_at <= now()");
    }
}
