package com.dbdbdeep.domain.rewrite.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 *
 * @param serviceKey     Rewrite가 X-API-Key로 보내는 키(REWRITE_SERVICE_KEY). 비면 두 API를 닫는다(503)
 * @param embeddingModel 저장된 사례 임베딩의 모델. 요청과 다르면 섞지 않고 거절한다
 * @param dimensions     임베딩 차원
 */
@ConfigurationProperties("rewrite-knowledge")
public record RewriteKnowledgeProperties(
        String serviceKey,
        @DefaultValue("text-embedding-3-small") String embeddingModel,
        @DefaultValue("1536") int dimensions) {

    /** DBDP-Agent case_store.api.PREPROCESSING_VERSION. 같은 전처리로 만든 임베딩만 검색한다 */
    public static final String PREPROCESSING_VERSION = "rewrite-search-v1";
}
