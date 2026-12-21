package com.dbdbdeep.domain.rewrite.service;

import com.dbdbdeep.domain.rewrite.config.RewriteKnowledgeProperties;
import com.dbdbdeep.domain.rewrite.dto.CaseSearchRequest;
import com.dbdbdeep.domain.rewrite.exception.RewriteKnowledgeException;
import com.dbdbdeep.domain.toolsession.service.TargetConnectionResolver;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.persistence.PersistenceException;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * 승인 사례 벡터 검색(Rewrite RAG의 검색 단계). 임베딩은 Rewrite가 만들어 보내고, 여기서는 pgvector 코사인 거리로
 * 가까운 승인 사례만 돌려준다. 검색 조건과 SQL은 DBDP-Agent case_store.api와 같다.
 *
 * <p>같은 DB의 사례만 돌려준다. 사례의 target_id는 승인한 대상(기본 대상 또는 연결 UUID)이라 연결을 다시 등록하거나
 * 같은 DB를 다른 연결로 쓰면 달라진다. 그래서 요청 대상의 DB 식별자를 구하고, 그 식별자를 가진 대상에서 승인됐거나
 * 사례 자체에 같은 db_key가 기록된 사례를 찾는다. 응답의 db_key·db_targets로 Rewrite도 같은 DB인지 다시 확인한다.
 */
@Service
public class CaseSearchService {

    static final int MAX_TOP_K = 50;
    static final int MAX_DIMENSIONS = 16000;

    private static final String SEARCH = """
            SELECT CAST(c.wire_case AS text) AS wire_case,
                   greatest(-1, least(1, 1 - (e.embedding OPERATOR(public.<=>) CAST(:vector AS public.vector)))) AS score
            FROM case_store.tuning_cases c JOIN case_store.tuning_case_embeddings e USING (case_id)
            WHERE (c.target_id IN (:targets) OR c.wire_case->>'db_key' = :dbKey)
              AND c.validation_status = 'validated' AND c.approval_status = 'approved'
              AND c.performance_improved AND c.split_partition = 'search'
              AND c.approved_at <= now()
              AND (c.valid_until IS NULL OR c.valid_until >= now())
              AND e.model = :model AND e.dimensions = :dimensions AND e.preprocessing_version = :preprocessing
            ORDER BY score DESC, c.case_id
            LIMIT :limit
            """;

    static final String SHADOW_MODEL = "BGE-M3-SQL-lora24-e9-s312";
    static final int SHADOW_DIMENSIONS = 1024;
    static final String SHADOW_VERSION = "rewrite-f11-v1";

    // The same statement checks partition coverage and ranks eligible approvals including the designated staging fixtures.
    // An incomplete index cannot produce a primary-only disagreement.
    private static final String SHADOW_SEARCH = """
            WITH eligible AS (
                SELECT c.case_id, c.wire_case, e.embedding
                FROM case_store.tuning_cases c
                LEFT JOIN case_store.tuning_case_embeddings e ON e.case_id = c.case_id
                  AND e.model = :model AND e.dimensions = :dimensions AND e.preprocessing_version = :preprocessing
                WHERE (c.target_id = :target OR (c.wire_case->>'approved_by' = 'staging-test-fixture'
                  AND (c.target_id IN (:targets) OR c.wire_case->>'db_key' = :dbKey)))
                  AND c.approval_status = 'approved' AND c.validation_status = 'validated'
                  AND c.performance_improved AND c.split_partition = 'search' AND c.approved_at <= now()
                  AND (c.valid_until IS NULL OR c.valid_until >= now())
                  AND nullif(trim(c.wire_case->>'approved_by'),'') IS NOT NULL
                  AND (c.wire_case->>'approved_by' = 'staging-test-fixture'
                       OR lower(c.wire_case->>'approved_by') !~ '(fixture|simulat|mock|assumed|^seed:)')
            ), coverage AS (
                SELECT count(*) > 0 AND count(embedding) = count(*) AS ready FROM eligible
            )
            SELECT coverage.ready, ranked.doc, ranked.score FROM coverage
            LEFT JOIN LATERAL (
                SELECT CAST(wire_case AS text) AS doc,
                    greatest(-1, least(1, 1 - (embedding OPERATOR(public.<=>) CAST(:vector AS public.vector)))) AS score,
                    case_id FROM eligible WHERE coverage.ready ORDER BY score DESC, case_id LIMIT :limit
            ) ranked ON true ORDER BY ranked.score DESC, ranked.case_id
            """;

    @PersistenceContext
    private EntityManager entityManager;

    @org.springframework.beans.factory.annotation.Value("${rewrite.bge-reference-target:}")
    private String referenceTarget;
    private final RewriteKnowledgeProperties properties;
    private final JsonMapper json;
    private final TargetConnectionResolver targets;

    public CaseSearchService(RewriteKnowledgeProperties properties, JsonMapper json, TargetConnectionResolver targets) {
        this.properties = properties;
        this.json = json;
        this.targets = targets;
    }

    @Transactional(readOnly = true)
    public JsonNode search(CaseSearchRequest request) {
        validate(request);
        String dbKey = targets.dbKeyOf(request.targetId());
        Set<String> sameDb = new LinkedHashSet<>(List.of(request.targetId()));
        sameDb.addAll(targets.targetsWithDbKey(dbKey));
        if (SHADOW_MODEL.equals(request.embeddingModel())) {
            return shadowSearch(request, dbKey, sameDb);
        }
        List<?> rows;
        try {
            rows = entityManager.createNativeQuery(SEARCH)
                    .setParameter("vector", literal(request.vector()))
                    .setParameter("targets", List.copyOf(sameDb))
                    .setParameter("dbKey", dbKey)
                    .setParameter("model", properties.embeddingModel())
                    .setParameter("dimensions", properties.dimensions())
                    .setParameter("preprocessing", RewriteKnowledgeProperties.PREPROCESSING_VERSION)
                    .setParameter("limit", request.topK())
                    .getResultList();
        } catch (PersistenceException e) {
            throw RewriteKnowledgeException.caseStoreUnavailable();
        }
        ObjectNode result = json.createObjectNode();
        result.put("embedding_model", properties.embeddingModel());
        result.put("dimensions", properties.dimensions());
        result.put("db_key", dbKey);
        ArrayNode dbTargets = result.putArray("db_targets");
        sameDb.forEach(dbTargets::add);
        ArrayNode matches = result.putArray("matches");
        for (Object row : rows) {
            Object[] columns = (Object[]) row;
            ObjectNode match = matches.addObject();
            match.put("score", ((Number) columns[1]).doubleValue());
            match.set("case", json.readTree((String) columns[0]));
        }
        return result;
    }

    private JsonNode shadowSearch(CaseSearchRequest request, String dbKey, Set<String> sameDb) {
        Set<String> searchable = new LinkedHashSet<>(sameDb);
        if (request.targetId().equals(referenceTarget)) {
            targets.stagingPeer(request.targetId()).ifPresent(peer -> {
                searchable.add(peer);
                searchable.addAll(targets.targetsWithDbKey(targets.dbKeyOf(peer)));
            });
        }
        List<?> rows;
        try {
            rows = entityManager.createNativeQuery(SHADOW_SEARCH)
                    .setParameter("target", request.targetId())
                    .setParameter("targets", List.copyOf(searchable))
                    .setParameter("dbKey", dbKey)
                    .setParameter("model", SHADOW_MODEL)
                    .setParameter("dimensions", SHADOW_DIMENSIONS)
                    .setParameter("preprocessing", SHADOW_VERSION)
                    .setParameter("vector", literal(request.vector()))
                    .setParameter("limit", request.topK()).getResultList();
        } catch (PersistenceException e) {
            throw RewriteKnowledgeException.caseStoreUnavailable();
        }
        ObjectNode result = json.createObjectNode();
        result.put("embedding_model", SHADOW_MODEL);
        result.put("dimensions", SHADOW_DIMENSIONS);
        result.put("preprocessing_version", SHADOW_VERSION);
        result.put("db_key", dbKey);
        ArrayNode dbTargets = result.putArray("db_targets");
        sameDb.forEach(dbTargets::add);
        result.put("shadow_index_ready", Boolean.TRUE.equals(((Object[]) rows.getFirst())[0]));
        ArrayNode references = result.putArray("staging_reference_ids");
        ArrayNode matches = result.putArray("matches");
        for (Object row : rows) {
            Object[] columns = (Object[]) row;
            if (columns[1] != null) {
                ObjectNode match = matches.addObject();
                JsonNode doc = json.readTree((String) columns[1]);
                match.set("case", doc);
                if (!sameDb.contains(doc.path("target_id").asString()) && !dbKey.equals(doc.path("db_key").asString())) {
                    references.add(doc.path("case_id").asString());
                }
                match.put("score", ((Number) columns[2]).doubleValue());
            }
        }
        return result;
    }

    /** DBDP-Agent SearchRequest와 같은 검사. 다른 모델·차원의 벡터는 섞지 않고 거절한다 */
    void validate(CaseSearchRequest r) {
        if (r.targetId() == null || r.targetId().isBlank()) {
            throw RewriteKnowledgeException.invalid("target_id가 필요합니다.");
        }
        if (!"approved".equals(r.approvalStatus())) {
            throw RewriteKnowledgeException.invalid("approval_status는 approved만 지원합니다.");
        }
        if (r.topK() < 1 || r.topK() > MAX_TOP_K) {
            throw RewriteKnowledgeException.invalid("top_k는 1~" + MAX_TOP_K + "입니다.");
        }
        if (r.dimensions() < 1 || r.dimensions() > MAX_DIMENSIONS || r.vector() == null
                || r.vector().size() != r.dimensions()) {
            throw RewriteKnowledgeException.invalid("vector 길이가 dimensions와 다릅니다.");
        }
        boolean supported = SHADOW_MODEL.equals(r.embeddingModel())
                ? r.dimensions() == SHADOW_DIMENSIONS
                : properties.embeddingModel().equals(r.embeddingModel()) && properties.dimensions() == r.dimensions();
        if (!supported) {
            throw RewriteKnowledgeException.invalid("임베딩 모델 또는 차원이 저장된 사례와 다릅니다.");
        }
        double max = 0;
        for (Double v : r.vector()) {
            // pgvector는 float4로 저장한다. 큰 값은 코사인 합에서 넘칠 수 있다
            if (v == null || !Double.isFinite(v) || Math.abs(v) > 1e12) {
                throw RewriteKnowledgeException.invalid("vector 값은 유한한 범위의 숫자여야 합니다.");
            }
            max = Math.max(max, Math.abs(v));
        }
        if (max < 1e-18) {
            throw RewriteKnowledgeException.invalid("vector의 크기가 0입니다.");
        }
    }

    static String literal(List<Double> vector) {
        return vector.stream().map(String::valueOf).collect(Collectors.joining(",", "[", "]"));
    }
}
