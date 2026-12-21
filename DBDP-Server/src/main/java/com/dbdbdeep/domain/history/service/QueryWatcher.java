package com.dbdbdeep.domain.history.service;

import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.targetdb.dto.ExplainMode;
import com.dbdbdeep.domain.targetdb.service.SqlFingerprint;
import com.dbdbdeep.domain.targetdb.service.TargetDbPlanService;
import java.time.Duration;
import java.util.Optional;
import java.util.OptionalLong;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 분석한 SQL을 관심 쿼리로 등록한다(#126). 실행하지 않는 EXPLAIN (VERBOSE)의 Query Identifier가
 * 상수만 다른 실행의 pg_stat_statements.queryid와 같아서(PostgreSQL 18, compute_query_id=on에서 확인),
 * 대상 DB에서 아직 실행된 적 없는 SQL도 미리 넣을 수 있다.
 *
 * <p>이 id는 상수로 실행한 경우의 queryid다. 앱이 바인드(PreparedStatement)로 실행하면 queryid가 다르므로(바인드 형마다도 다름),
 * 문장 지문({@link SqlFingerprint})을 같이 저장하고 1분 수집({@link WatchedQueryMatcher})이 지문이 같은 queryid를 더한다.
 * 남는 한계: 앱이 상수 일부만 바인드하거나 문장을 다르게 쓰면(별칭, 조건 순서) 다른 쿼리로 본다.
 */
@Slf4j
@Component
public class QueryWatcher {

    /** 분석 뒤 관심 쿼리로 보는 기간(다시 분석하면 연장). 쌓인 1분 이력(query_sample)은 7일 보관이다 */
    static final Duration KEEP = Duration.ofDays(30);
    static final String ANALYSIS = "ANALYSIS";

    private final TargetDbPlanService planService;
    private final TargetDataSourceRegistry dataSources;
    private final WatchedQueryStore store;
    private final JsonMapper jsonMapper;

    public QueryWatcher(TargetDbPlanService planService, TargetDataSourceRegistry dataSources, WatchedQueryStore store,
                        JsonMapper jsonMapper) {
        this.planService = planService;
        this.dataSources = dataSources;
        this.store = store;
        this.jsonMapper = jsonMapper;
    }

    /**
     * 기본 대상(connectionId null)은 1분 수집 대상이 아니라 건너뛴다. 실패해도 분석에 영향이 없게 예외를 밖으로 내지 않는다
     */
    public void watch(UUID connectionId, String sql) {
        if (connectionId == null) {
            return;
        }
        Optional<String> fingerprint = SqlFingerprint.of(sql);
        if (fingerprint.isEmpty()) {
            return;
        }
        try {
            String json = planService.explain(dataSources.get(connectionId), sql, ExplainMode.IDENTIFY).planJson();
            OptionalLong queryId = queryId(jsonMapper, json);
            if (queryId.isPresent()) {
                store.watch(connectionId, queryId.getAsLong(), fingerprint.get(), ANALYSIS, KEEP);
            } else {
                log.debug("쿼리 식별자 없음(compute_query_id 꺼짐) connectionId={}", connectionId);
            }
        } catch (RuntimeException e) {
            log.debug("관심 쿼리 등록 실패 connectionId={} {}", connectionId, e.getClass().getSimpleName());
        }
    }

    /** EXPLAIN (VERBOSE, FORMAT JSON) 결과의 Query Identifier. 없거나 0이면 비어 있다 */
    public static OptionalLong queryId(JsonMapper jsonMapper, String planJson) {
        JsonNode id = jsonMapper.readTree(planJson).path(0).path("Query Identifier");
        if (!id.isIntegralNumber() || id.asLong() == 0) {
            return OptionalLong.empty();
        }
        return OptionalLong.of(id.asLong());
    }
}
