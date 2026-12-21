package com.dbdbdeep.domain.querycatalog.service;

import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.targetdb.service.QueryNameGenerator;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * 서비스 쿼리에 JPA식 이름을 붙인다(#196). 서비스의 스테이징·운영 연결 문장 목록(query_statement)을 지문으로 묶어,
 * 이름이 없는 지문만 이름을 짓는다. 새 문장이 수집될 때(QueryStatementRecorder)와 앱 시작 때(빠진 것 채우기) 부른다.
 *
 * <p>이름이 겹치면 구분 이름(조인 대상, 고르는 열)을 쓰고, 그래도 겹치면 {@code _2, _3}을 붙인다. 자동 이름은 폴더가 없어(미분류)
 * 미분류 안에서만 겹치지 않으면 되고, DB 제약(uq_service_query_folder_name)이 보장한다. 실패해도 수집에는 영향이 없다.
 *
 * <p>이름과 함께 문장(service_query.sql, $n 전체 문장)도 남긴다. 문장 목록 저장본은 500자에서 잘리므로 잘리지 않은 것만 넣고,
 * 나머지는 수집기가 전체 문장으로 채운다({@link #fillSql}).
 */
@Slf4j
@Component
public class ServiceQueryNamer {

    /** 이름 최대 길이(V36) */
    static final int MAX = 100;
    /** query_statement 저장 길이(QueryStatementStore.TEXT_LENGTH). 이 길이면 잘린 문장 */
    static final int STORED_LENGTH = 500;
    /** 한 번에 이름을 붙이는 지문 수. 남은 것은 다음 수집 때 */
    static final int PER_RUN = 500;

    private final JdbcTemplate appDb;
    private final DbConnectionRepository connections;

    public ServiceQueryNamer(JdbcTemplate appDb, DbConnectionRepository connections) {
        this.appDb = appDb;
        this.connections = connections;
    }

    /** 이 연결이 속한 서비스에서 이름 없는 쿼리에 이름을 붙인다 */
    public void nameForConnection(UUID connectionId) {
        try {
            connections.findById(connectionId).map(DbConnection::getServiceId).ifPresent(this::nameMissing);
        } catch (RuntimeException e) {
            log.warn("쿼리 이름을 붙이지 못함: connectionId={}", connectionId, e);
        }
    }

    /** 앱 시작 때 모든 서비스의 빠진 이름을 채운다(배포 직후 기존 쿼리 포함) */
    @EventListener(ApplicationReadyEvent.class)
    public void nameAllOnStart() {
        Thread.ofVirtual().name("query-namer").start(() -> {
            try {
                appDb.queryForList("select id from db_service", UUID.class).forEach(this::nameMissing);
            } catch (RuntimeException e) {
                log.warn("시작 때 쿼리 이름 채우기 실패", e);
            }
        });
    }

    /** 이 서비스에서 이름 없는 지문에 이름을 붙인다. 붙인 개수 */
    public synchronized int nameMissing(UUID serviceId) {
        List<Unnamed> unnamed = appDb.query("""
                select distinct on (qs.fingerprint) qs.fingerprint, qs.query
                  from query_statement qs join db_connection c on c.id = qs.connection_id
                 where c.service_id = ? and qs.fingerprint is not null
                   and not exists (select 1 from service_query n
                                    where n.service_id = c.service_id and n.fingerprint = qs.fingerprint)
                 order by qs.fingerprint, qs.first_seen
                 limit ?""", (rs, n) -> new Unnamed(rs.getString(1), rs.getString(2)), serviceId, PER_RUN);
        if (unnamed.isEmpty()) {
            return 0;
        }
        Set<String> taken = new HashSet<>(appDb.queryForList(
                "select name from service_query where service_id = ? and folder is null", String.class, serviceId));
        int named = 0;
        for (Unnamed u : unnamed) {
            String sql = u.query().length() < STORED_LENGTH ? u.query() : null;
            if (allocate(serviceId, u.fingerprint(), sql, candidates(u), taken) != null) {
                named++;
            }
        }
        return named;
    }

    /** 이 연결이 속한 서비스의 지문별 이름(없는 지문은 빠짐) */
    public Map<String, String> names(UUID connectionId, Collection<String> fingerprints) {
        Map<String, String> found = new HashMap<>();
        if (fingerprints.isEmpty()) {
            return found;
        }
        appDb.query(con -> {
            var ps = con.prepareStatement("""
                    select n.fingerprint, n.name from service_query n join db_connection c on c.service_id = n.service_id
                     where c.id = ? and n.fingerprint = any(?)""");
            ps.setObject(1, connectionId);
            ps.setArray(2, con.createArrayOf("varchar", fingerprints.toArray()));
            return ps;
        }, rs -> {
            found.put(rs.getString(1), rs.getString(2));
        });
        return found;
    }

    /** 지문별 서비스 도메인(폴더). 미분류(null)는 넣지 않는다 */
    public Map<String, String> folders(UUID connectionId, Collection<String> fingerprints) {
        Map<String, String> found = new HashMap<>();
        if (fingerprints.isEmpty()) {
            return found;
        }
        appDb.query(con -> {
            var ps = con.prepareStatement("""
                    select n.fingerprint, n.folder from service_query n join db_connection c on c.service_id = n.service_id
                     where c.id = ? and n.fingerprint = any(?) and n.folder is not null""");
            ps.setObject(1, connectionId);
            ps.setArray(2, con.createArrayOf("varchar", fingerprints.toArray()));
            return ps;
        }, rs -> {
            found.put(rs.getString(1), rs.getString(2));
        });
        return found;
    }

    /** 이 연결의 queryid 중 서비스 쿼리 문장이 빈 지문의 것(전체 문장을 다시 읽을 대상) */
    public List<Long> missingSql(UUID connectionId, Collection<Long> queryIds) {
        try {
            return appDb.query(con -> {
                var ps = con.prepareStatement("""
                        select distinct on (qs.fingerprint) qs.query_id
                          from query_statement qs
                          join db_connection c on c.id = qs.connection_id
                          join service_query q on q.service_id = c.service_id and q.fingerprint = qs.fingerprint
                         where qs.connection_id = ? and qs.query_id = any(?) and q.sql is null""");
                ps.setObject(1, connectionId);
                ps.setArray(2, con.createArrayOf("bigint", queryIds.toArray()));
                return ps;
            }, (rs, n) -> rs.getLong(1));
        } catch (RuntimeException e) {
            log.warn("문장이 빈 서비스 쿼리를 찾지 못함: connectionId={}", connectionId, e);
            return List.of();
        }
    }

    /**
     * 이 연결이 속한 서비스에서 문장이 빈 지문에 전체 문장($n)을 채운다(옛 이름 이전, 잘린 저장본). 수집기가 문장을 읽을 때 부른다.
     * texts: 지문 → pg_stat_statements 전체 문장
     */
    public void fillSql(UUID connectionId, Map<String, String> texts) {
        if (texts.isEmpty()) {
            return;
        }
        try {
            List<Object[]> args = texts.entrySet().stream()
                    .map(e -> new Object[] {e.getValue(), connectionId, e.getKey()}).toList();
            appDb.batchUpdate("""
                    update service_query q set sql = ?
                      from db_connection c
                     where c.id = ? and q.service_id = c.service_id and q.fingerprint = ? and q.sql is null""", args);
        } catch (RuntimeException e) {
            log.warn("쿼리 문장을 채우지 못함: connectionId={}", connectionId, e);
        }
    }

    private static List<String> candidates(Unnamed u) {
        List<String> c = QueryNameGenerator.candidates(u.query());
        return c.isEmpty() ? List.of("query" + u.fingerprint().substring(0, Math.min(8, u.fingerprint().length()))) : c;
    }

    /** 겹치지 않는 이름을 저장한다. 다른 곳에서 같은 지문에 먼저 이름을 붙였으면 null */
    String allocate(UUID serviceId, String fingerprint, String sql, List<String> candidates, Set<String> taken) {
        for (String c : candidates) {
            String name = cut(c, MAX);
            Boolean saved = tryInsert(serviceId, fingerprint, name, sql, taken);
            if (saved == null) {
                return null;
            }
            if (saved) {
                return name;
            }
        }
        String base = candidates.getFirst();
        for (int i = 2; ; i++) {
            String suffix = "_" + i;
            String name = cut(base, MAX - suffix.length()) + suffix;
            Boolean saved = tryInsert(serviceId, fingerprint, name, sql, taken);
            if (saved == null) {
                return null;
            }
            if (saved) {
                return name;
            }
        }
    }

    /** 저장했으면 true, 이름이 겹치면 false, 지문에 이미 이름이 있으면 null */
    private Boolean tryInsert(UUID serviceId, String fingerprint, String name, String sql, Set<String> taken) {
        if (taken.contains(name)) {
            return false;
        }
        int rows = appDb.update("""
                insert into service_query (service_id, fingerprint, name, sql) values (?, ?, ?, ?)
                on conflict do nothing""", serviceId, fingerprint, name, sql);
        if (rows > 0) {
            taken.add(name);
            return true;
        }
        Integer named = appDb.queryForObject(
                "select count(*) from service_query where service_id = ? and fingerprint = ?", Integer.class,
                serviceId, fingerprint);
        if (named != null && named > 0) {
            return null;
        }
        taken.add(name);
        return false;
    }

    private static String cut(String name, int max) {
        return name.length() > max ? name.substring(0, max) : name;
    }

    private record Unnamed(String fingerprint, String query) {
    }
}
