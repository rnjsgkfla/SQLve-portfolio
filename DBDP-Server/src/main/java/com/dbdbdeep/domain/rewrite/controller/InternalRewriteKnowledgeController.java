package com.dbdbdeep.domain.rewrite.controller;

import com.dbdbdeep.domain.rewrite.dto.CaseSearchRequest;
import com.dbdbdeep.domain.rewrite.dto.SchemaCompatibilityRequest;
import com.dbdbdeep.domain.rewrite.dto.SchemaCompatibilityResponse;
import com.dbdbdeep.domain.rewrite.dto.SchemaLookupRequest;
import com.dbdbdeep.domain.rewrite.service.CaseSearchService;
import com.dbdbdeep.domain.rewrite.service.SchemaLookupService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Rewrite 에이전트의 지식 API(클러스터 내부 전용, X-API-Key). Rewrite의 REWRITE_KNOWLEDGE_URL을
 * http://backend:8080/internal/rewrite로 두면 /v1/cases/search, /v1/schemas/lookup을 여기로 부른다.
 */
@Tag(name = "Internal: Rewrite knowledge", description = "Rewrite 에이전트 전용 사례 검색·스키마 조회(클러스터 내부, X-API-Key)")
@RestController
@RequestMapping("/internal/rewrite/v1")
public class InternalRewriteKnowledgeController {

    private final CaseSearchService cases;
    private final SchemaLookupService schemas;

    public InternalRewriteKnowledgeController(CaseSearchService cases, SchemaLookupService schemas) {
        this.cases = cases;
        this.schemas = schemas;
    }

    @Operation(summary = "승인 사례 벡터 검색", description = "Rewrite가 만든 임베딩과 가까운 승인·검증 완료 사례(pgvector 코사인)")
    @PostMapping("/cases/search")
    public JsonNode search(@RequestBody CaseSearchRequest request) {
        return cases.search(request);
    }

    @Operation(summary = "스키마 조회", description = "요청 때 대상 DB를 바로 수집해 요청한 테이블만 돌려준다(freshness=live). 수집에 실패하면 최신 스냅숏(freshness=stale). "
            + "schema_revision은 v{스냅숏 버전}이고, 구조가 바뀐 경우에만 오른다")
    @PostMapping("/schemas/lookup")
    public JsonNode lookup(@RequestBody SchemaLookupRequest request) {
        return schemas.lookup(request);
    }

    @Operation(summary = "승인 사례의 스키마 호환성", description = "승인 시 수집본과 최신 수집본에서 지정 테이블의 구조를 비교")
    @PostMapping("/schemas/compatibility")
    public SchemaCompatibilityResponse compatibility(@RequestBody SchemaCompatibilityRequest request) {
        return schemas.compatibility(request);
    }
}
