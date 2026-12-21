package com.dbdbdeep.domain.rewrite.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import java.util.List;

public record SchemaCompatibilityRequest(
        @JsonProperty("target_id") String targetId,
        @JsonProperty("schema_revision") String schemaRevision,
        @JsonProperty("baseline_schema_revision") String baselineSchemaRevision,
        @JsonProperty("relations") List<SchemaLookupRequest.Relation> relations) {
}
