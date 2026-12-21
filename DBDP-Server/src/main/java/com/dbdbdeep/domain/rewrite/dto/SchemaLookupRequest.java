package com.dbdbdeep.domain.rewrite.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

/**
 * Rewrite의 스키마 조회 요청. keywords는 SQL에서 읽은 "schema.table", 스키마가 없으면 ".table"이다
 * (DBDP-Agent rewrite.tools.sql.keywords). relations는 이미 확인한 실제 객체다.
 */
public record SchemaLookupRequest(
        @JsonProperty("target_id") String targetId,
        @JsonProperty("keywords") List<String> keywords,
        @JsonProperty("relations") List<Relation> relations,
        @JsonProperty("schema_revision") String schemaRevision) {

    public record Relation(@JsonProperty("schema_name") String schemaName, @JsonProperty("table") String table) {
    }
}
