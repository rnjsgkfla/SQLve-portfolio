package com.dbdbdeep.domain.rewrite.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

/** Rewrite의 사례 검색 요청(DBDP-Agent case_store.api.SearchRequest와 같은 계약) */
public record CaseSearchRequest(
        @JsonProperty("target_id") String targetId,
        @JsonProperty("vector") List<Double> vector,
        @JsonProperty("embedding_model") String embeddingModel,
        @JsonProperty("dimensions") int dimensions,
        @JsonProperty("top_k") int topK,
        @JsonProperty("approval_status") String approvalStatus) {
}
