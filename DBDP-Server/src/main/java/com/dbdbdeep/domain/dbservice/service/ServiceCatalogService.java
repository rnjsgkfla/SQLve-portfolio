package com.dbdbdeep.domain.dbservice.service;

import com.dbdbdeep.domain.connection.entity.ConnectionStatus;
import com.dbdbdeep.domain.connection.entity.DbEnvironment;
import com.dbdbdeep.domain.dbservice.dto.DbEngine;
import com.dbdbdeep.domain.dbservice.dto.ServiceConnectionView;
import com.dbdbdeep.domain.dbservice.dto.ServiceListResponse;
import com.dbdbdeep.domain.dbservice.dto.ServiceSummary;
import com.dbdbdeep.domain.dbservice.exception.ServiceNotFoundException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * 서비스 선택 화면용 서비스 요약(#183). 서비스마다 스테이징·운영 연결 상태와, 분석 연결(스테이징)의 최신 스키마 스냅샷·분석 이력을 모은다.
 * 사용자별 접근 권한은 MVP에서 빼서, 로그인한 직원 모두에게 모든 서비스가 보인다.
 */
@Service
public class ServiceCatalogService {

    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    /**
     * 연결 한 줄씩 읽어 Java에서 서비스로 묶는다.
     * snap: 연결별 최신 스냅샷(테이블 수, 크기 합)
     * ana: 연결별 개선 필요 SQL 수(판정 FIX·OPS_ACTION, sql_hash 기준 중복 제거)와 마지막 완료 시각
     * mine: 로그인한 직원이 연결별로 마지막에 분석한 시각
     */
    private static final String SQL = """
            with snap as (
                select distinct on (connection_id) connection_id, table_count, collected_at,
                       (select sum((t ->> 'totalBytes')::bigint)::bigint
                          from jsonb_array_elements(snapshot_json -> 'tables') t) as total_bytes
                  from schema_snapshot
                 where connection_id is not null
                 order by connection_id, version desc
            ), ana as (
                select r.connection_id,
                       count(distinct r.sql_hash) filter (where ai.diagnosis_json ->> 'verdict' in ('FIX', 'OPS_ACTION')) as issue_count,
                       max(r.updated_at) filter (where r.status = 'DONE') as last_measured
                  from analysis_request r
                  left join analysis_ai_result ai on ai.analysis_id = r.id
                 where r.connection_id is not null
                 group by r.connection_id
            ), mine as (
                select connection_id, max(created_at) as last_used
                  from analysis_request
                 where requested_by = ? and connection_id is not null
                 group by connection_id
            )
            select s.id as service_id, s.name as service_name, s.description as service_description,
                   c.id, c.database_name, c.status, c.server_version, c.environment,
                   snap.table_count, snap.total_bytes, snap.collected_at,
                   ana.issue_count, ana.last_measured, mine.last_used
              from db_service s
              join db_connection c on c.service_id = s.id
              left join snap on snap.connection_id = c.id
              left join ana on ana.connection_id = c.id
              left join mine on mine.connection_id = c.id
            """;

    private final JdbcTemplate appDb;

    private final ServiceMembershipService membership;

    public ServiceCatalogService(JdbcTemplate appDb, ServiceMembershipService membership) {
        this.membership = membership;
        this.appDb = appDb;
    }

    /**
     * @param employeeNo 로그인한 직원 사번('최근 사용' 계산)
     * @param engine     엔진 필터. null이면 전체
     * @param query      이름·DB 이름·설명 검색어(대소문자 무시). 비우면 전체
     * @param hidden     true면 이 직원이 목록에서 뺀 서비스만, false면 뺀 서비스를 제외(#206)
     */
    public ServiceListResponse list(String employeeNo, DbEngine engine, String query, boolean hidden) {
        java.util.Set<UUID> hiddenIds = membership.hidden(employeeNo);
        List<ServiceSummary> all = all(employeeNo).stream()
                .filter(s -> hiddenIds.contains(s.serviceId()) == hidden).toList();
        String q = query == null ? "" : query.strip().toLowerCase(Locale.ROOT);
        List<ServiceSummary> matched = all.stream().filter(s -> matches(s, q)).toList();

        Map<String, Integer> counts = new LinkedHashMap<>();
        counts.put("all", matched.size());
        for (DbEngine e : DbEngine.values()) {
            counts.put(e.name(), (int) matched.stream().filter(s -> s.engine() == e).count());
        }

        UUID recent = matched.stream().filter(s -> s.lastUsedAt() != null)
                .max(Comparator.comparing(ServiceSummary::lastUsedAt))
                .map(ServiceSummary::serviceId).orElse(null);
        List<ServiceSummary> items = matched.stream()
                .filter(s -> engine == null || s.engine() == engine)
                .map(s -> s.serviceId().equals(recent) ? s.recent() : s)
                .sorted(Comparator.comparing(ServiceSummary::lastUsedAt, Comparator.nullsLast(Comparator.reverseOrder()))
                        .thenComparing(ServiceSummary::name))
                .toList();
        return new ServiceListResponse(counts, items);
    }

    /** 서비스 하나. recentlyUsed는 목록에서만 계산하므로 false */
    public ServiceSummary get(UUID serviceId, String employeeNo) {
        return all(employeeNo).stream().filter(s -> s.serviceId().equals(serviceId)).findFirst()
                .orElseThrow(ServiceNotFoundException::new);
    }

    private List<ServiceSummary> all(String employeeNo) {
        Map<UUID, Group> groups = new LinkedHashMap<>();
        appDb.query(SQL, rs -> {
            UUID serviceId = rs.getObject("service_id", UUID.class);
            Group g = groups.computeIfAbsent(serviceId, id -> new Group());
            g.name = rs.getString("service_name");
            g.description = rs.getString("service_description");
            Row row = row(rs);
            if (row.role == DbEnvironment.STAGING) {
                g.staging = row;
            } else {
                g.production = row;
            }
        }, employeeNo);
        return groups.entrySet().stream().map(e -> e.getValue().summary(e.getKey())).toList();
    }

    private static boolean matches(ServiceSummary s, String q) {
        if (q.isEmpty()) {
            return true;
        }
        return contains(s.name(), q) || contains(s.description(), q)
                || (s.staging() != null && contains(s.staging().database(), q))
                || (s.production() != null && contains(s.production().database(), q));
    }

    private static boolean contains(String value, String q) {
        return value != null && value.toLowerCase(Locale.ROOT).contains(q);
    }

    private static Row row(ResultSet rs) throws SQLException {
        Long issueCount = rs.getObject("issue_count", Long.class);
        return new Row(rs.getObject("id", UUID.class), rs.getString("database_name"),
                ConnectionStatus.valueOf(rs.getString("status")), majorVersion(rs.getString("server_version")),
                DbEnvironment.valueOf(rs.getString("environment")),
                rs.getObject("table_count", Integer.class), rs.getObject("total_bytes", Long.class),
                time(rs, "collected_at"), issueCount == null ? null : Math.toIntExact(issueCount),
                time(rs, "last_measured"), time(rs, "last_used"));
    }

    /** "17.2 (Debian 17.2-1.pgdg120+1)" → "17" */
    static String majorVersion(String serverVersion) {
        if (serverVersion == null || serverVersion.isBlank()) {
            return null;
        }
        String head = serverVersion.strip().split("[ .]", 2)[0];
        return head.chars().allMatch(Character::isDigit) ? head : null;
    }

    private static OffsetDateTime time(ResultSet rs, String column) throws SQLException {
        Timestamp ts = rs.getTimestamp(column);
        return ts == null ? null : OffsetDateTime.ofInstant(ts.toInstant(), SEOUL);
    }

    private record Row(UUID id, String database, ConnectionStatus status, String engineVersion, DbEnvironment role,
                       Integer tableCount, Long totalBytes, OffsetDateTime collectedAt, Integer issueCount,
                       OffsetDateTime lastMeasured, OffsetDateTime lastUsed) {

        ServiceConnectionView view() {
            return new ServiceConnectionView(id, database, status, engineVersion);
        }
    }

    private static final class Group {
        String name;
        String description;
        Row staging;
        Row production;

        ServiceSummary summary(UUID serviceId) {
            // 분석은 스테이징, 모니터링은 운영. 한쪽만 있는 예전 서비스는 있는 쪽을 쓴다
            Row analysis = staging != null ? staging : production;
            Row monitoring = production != null ? production : staging;
            OffsetDateTime lastUsed = latest(staging == null ? null : staging.lastUsed(),
                    production == null ? null : production.lastUsed());
            // 끝난 분석이 없으면 측정 전(null)
            Integer issues = analysis.lastMeasured() == null ? null : analysis.issueCount();
            return new ServiceSummary(serviceId, name, description,
                    // 지금은 PostgreSQL 연결만 등록할 수 있다
                    DbEngine.POSTGRESQL, analysis.engineVersion(),
                    staging == null ? null : staging.view(), production == null ? null : production.view(),
                    analysis.id(), monitoring.id(), lastUsed, false,
                    analysis.tableCount(), analysis.totalBytes(), analysis.collectedAt(), issues, analysis.lastMeasured());
        }

        private static OffsetDateTime latest(OffsetDateTime a, OffsetDateTime b) {
            if (a == null || b == null) {
                return a != null ? a : b;
            }
            return a.isAfter(b) ? a : b;
        }
    }
}
