package com.dbdbdeep.domain.erdmap.service;

import com.dbdbdeep.domain.connection.entity.DbConnection;
import com.dbdbdeep.domain.connection.exception.ConnectionNotFoundException;
import com.dbdbdeep.domain.connection.repository.DbConnectionRepository;
import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.dashboard.service.CurrentSessionReader;
import com.dbdbdeep.domain.dashboard.service.CurrentSessions.Blocked;
import com.dbdbdeep.domain.erdmap.dto.ErdMap;
import com.dbdbdeep.domain.erdmap.exception.ErdMapNotFoundException;
import com.dbdbdeep.domain.erdmap.exception.ErdMapTargetException;
import com.dbdbdeep.domain.erdmap.service.ErdMapBuilder.MeasuredQuery;
import com.dbdbdeep.domain.plan.exception.PlanParseException;
import com.dbdbdeep.domain.plan.service.PlanConverter;
import com.dbdbdeep.domain.schema.service.SchemaSnapshotService;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.Objects;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** 이 연결에서 실측한 분석(SQL마다 최신 1건)으로 ERD 병목 맵을 만든다 */
@Slf4j
@Service
public class ErdMapService {

    /** 같은 SQL은 마지막 실측만. 최근 것부터 최대 300개 */
    private static final String PLANS = """
            select id, sql_hash, sql_text, plan_json from (
                select distinct on (r.sql_hash) r.id, r.sql_hash, r.sql_text, p.plan_json::text as plan_json, r.created_at
                  from analysis_request r
                  join analysis_plan p on p.analysis_id = r.id and p.kind = 'MEASURED'
                 where r.connection_id = ? and r.created_at >= now() - make_interval(days => ?)
                 order by r.sql_hash, r.created_at desc
            ) latest order by created_at desc limit 300""";

    private final DbConnectionRepository connections;
    private final TargetDataSourceRegistry dataSources;
    private final SchemaSnapshotService schemas;
    private final PlanConverter converter;
    private final JdbcTemplate appDb;
    private final CurrentSessionReader sessions;
    private final SqlDisplayMasking masking;

    public ErdMapService(DbConnectionRepository connections, TargetDataSourceRegistry dataSources,
                         SchemaSnapshotService schemas, PlanConverter converter, JdbcTemplate appDb,
                         CurrentSessionReader sessions, SqlDisplayMasking masking) {
        this.masking = masking;
        this.sessions = sessions;
        this.connections = connections;
        this.dataSources = dataSources;
        this.schemas = schemas;
        this.converter = converter;
        this.appDb = appDb;
    }

    public ErdMap build(UUID connectionId) {
        DbConnection connection = connections.findById(connectionId).orElseThrow(ConnectionNotFoundException::new);
        List<MeasuredQuery> queries = appDb.query(PLANS, (rs, n) -> {
            String hash = rs.getString("sql_hash");
            try {
                // 쿼리 이름을 따로 저장하지 않아 해시 앞자리로 구분한다
                return new MeasuredQuery("q-" + hash.substring(0, Math.min(8, hash.length())), rs.getString("sql_text"),
                        converter.convert(rs.getString("plan_json")), rs.getObject("id", UUID.class));
            } catch (PlanParseException e) {
                log.warn("ERD 맵에서 읽을 수 없는 실행계획을 건너뜀 sqlHash={}", hash);
                return null;
            }
        }, connectionId, ErdMapBuilder.WINDOW_DAYS).stream().filter(Objects::nonNull).toList();
        if (queries.isEmpty()) {
            throw new ErdMapNotFoundException();
        }
        ErdMapBuilder.SchemaVersion version = schemas.latestSnapshot(connectionId)
                .map(s -> new ErdMapBuilder.SchemaVersion(s.getVersion(), s.getCollectedAt().atZone(SEOUL).toOffsetDateTime()))
                .orElse(null);
        return ErdMapBuilder.build(connection.getDatabaseName(), queries,
                schemas.latestCatalog(connectionId).orElse(null), sharedBuffers(connectionId),
                version, lockWaiters(sessions.read(connectionId).blocked()), lockHolders(connectionId),
                issueQueries(connectionId), masking::sql);
    }

    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    /** 테이블별로 락을 기다리는 세션 수. 한 세션이 여러 블로커를 기다려도 한 번만 센다 */
    static Map<String, Integer> lockWaiters(List<Blocked> blocked) {
        Map<String, Set<Integer>> pids = new HashMap<>();
        blocked.stream().filter(b -> b.table() != null && !"-".equals(b.table()))
                .forEach(b -> pids.computeIfAbsent(b.table(), t -> new HashSet<>()).add(b.pid()));
        Map<String, Integer> counts = new HashMap<>();
        pids.forEach((t, set) -> counts.put(t, set.size()));
        return counts;
    }

    /** 개선 필요 쿼리: 집계 기간 안에서 판정이 FIX·OPS_ACTION인 서로 다른 SQL 수(서비스 선택 화면과 같은 기준) */
    private static final String ISSUES = """
            select count(distinct r.sql_hash)
              from analysis_request r
              join analysis_ai_result ai on ai.analysis_id = r.id
             where r.connection_id = ? and r.created_at >= now() - make_interval(days => ?)
               and ai.diagnosis_json ->> 'verdict' in ('FIX', 'OPS_ACTION')""";

    private int issueQueries(UUID connectionId) {
        Long n = appDb.queryForObject(ISSUES, Long.class, connectionId, ErdMapBuilder.WINDOW_DAYS);
        return n == null ? 0 : n.intValue();
    }

    /**
     * 테이블별 락 보유 세션 수. 모든 SELECT가 잡는 AccessShare, 일반 쓰기의 RowShare·RowExclusive는 늘 있으므로 빼고,
     * 강한 락(ShareUpdateExclusive 이상: VACUUM·인덱스 생성·ALTER·LOCK TABLE 등)이거나 지금 다른 세션을 막고 있는 락만 센다.
     */
    private static final String HOLDERS = """
            with blockers as (
                select distinct unnest(pg_blocking_pids(pid)) as pid from pg_stat_activity where wait_event_type = 'Lock'
            )
            select c.relname, count(distinct l.pid) as holders
              from pg_locks l
              join pg_class c on c.oid = l.relation
              join pg_namespace n on n.oid = c.relnamespace
             where l.locktype = 'relation' and l.granted and l.pid <> pg_backend_pid()
               and c.relkind in ('r', 'p') and n.nspname not in ('pg_catalog', 'information_schema')
               and (l.mode in ('ShareUpdateExclusiveLock', 'ShareLock', 'ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock')
                    or l.pid in (select pid from blockers))
             group by c.relname""";

    private Map<String, Integer> lockHolders(UUID connectionId) {
        JdbcTemplate target = new JdbcTemplate(dataSources.get(connectionId));
        target.setQueryTimeout(5);
        Map<String, Integer> counts = new HashMap<>();
        try {
            target.query(HOLDERS, rs -> {
                counts.put(rs.getString("relname"), rs.getInt("holders"));
            });
        } catch (DataAccessException e) {
            // 락 표시는 보조 정보라 실패해도 맵은 보여준다
            log.warn("ERD 맵 락 보유 조회 실패 connectionId={}", connectionId);
        }
        return counts;
    }

    private long sharedBuffers(UUID connectionId) {
        JdbcTemplate target = new JdbcTemplate(dataSources.get(connectionId));
        target.setQueryTimeout(5);
        try {
            Long bytes = target.queryForObject("select pg_size_bytes(current_setting('shared_buffers'))", Long.class);
            return bytes == null ? 0 : bytes;
        } catch (DataAccessException e) {
            throw new ErdMapTargetException();
        }
    }
}
