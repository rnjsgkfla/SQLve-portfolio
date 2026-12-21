package com.dbdbdeep.domain.rewrite.service;

import com.dbdbdeep.domain.rewrite.dto.SchemaCompatibilityRequest;
import com.dbdbdeep.domain.rewrite.dto.SchemaCompatibilityResponse;
import com.dbdbdeep.domain.rewrite.dto.SchemaLookupRequest;
import com.dbdbdeep.domain.rewrite.exception.RewriteKnowledgeException;
import com.dbdbdeep.domain.schema.dto.ColumnInfo;
import com.dbdbdeep.domain.schema.dto.IndexInfo;
import com.dbdbdeep.domain.schema.dto.SchemaCatalog;
import com.dbdbdeep.domain.schema.dto.TableInfo;
import com.dbdbdeep.domain.schema.entity.SchemaSnapshot;
import com.dbdbdeep.domain.schema.repository.SchemaSnapshotRepository;
import com.dbdbdeep.domain.toolsession.service.TargetConnectionResolver;
import com.dbdbdeep.domain.schema.service.SchemaSnapshotService;
import com.dbdbdeep.domain.schema.service.SchemaSnapshotService.LiveSchema;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Rewrite의 스키마 조회. 요청 때마다 대상 DB를 바로 수집해 요청한 테이블만 Rewrite 형식
 * (rewrite.core.models.SchemaSnapshot)으로 돌려준다(#101).
 *
 * <p>schema_revision은 "v{스냅숏 버전}"이다. 구조(컬럼·제약·인덱스)가 바뀐 경우에만 새 버전이 저장되므로
 * DDL이 바뀔 때만 오른다. 승인 사례의 schema_revision도 이 값으로 적는다.
 * 수집에 실패하면 최신 스냅숏으로 응답하고 freshness를 "stale"로 표시한다(성공은 "live").
 * 스키마 없는 이름(".table")은 이미 확인한 relation을 우선하고, 그 밖에는 public 또는 같은 이름의 첫 테이블을 고른다.
 */
@Service
public class SchemaLookupService {

    static final String DEFAULT_SCHEMA = "public";
    private static final Logger log = LoggerFactory.getLogger(SchemaLookupService.class);

    private final SchemaSnapshotRepository snapshots;
    private final SchemaSnapshotService schemaService;
    private final JsonMapper json;

    public SchemaLookupService(SchemaSnapshotRepository snapshots, SchemaSnapshotService schemaService, JsonMapper json) {
        this.snapshots = snapshots;
        this.schemaService = schemaService;
        this.json = json;
    }

    public static String revision(SchemaSnapshot snapshot) {
        return "v" + snapshot.getVersion();
    }

    public JsonNode lookup(SchemaLookupRequest request) {
        UUID connectionId = connectionId(request.targetId());
        SchemaSnapshot snapshot;
        SchemaCatalog catalog;
        String freshness;
        Instant observedAt;
        try {
            LiveSchema live = schemaService.refreshIfChanged(connectionId);
            snapshot = live.snapshot();
            catalog = live.catalog();
            freshness = "live";
            observedAt = Instant.now();
        } catch (RuntimeException e) {
            // 대상 DB 장애·시간 초과·없는 연결: 최신 스냅숏으로 응답하고, 그것도 없으면 404
            log.warn("Rewrite 스키마 실시간 수집 실패, 최신 스냅숏으로 응답: target={} cause={}",
                    request.targetId(), e.toString());
            snapshot = snapshots.findLatest(connectionId).orElseThrow(RewriteKnowledgeException::schemaNotFound);
            catalog = json.readValue(snapshot.getSnapshotJson(), SchemaCatalog.class);
            freshness = "stale";
            observedAt = snapshot.getCollectedAt();
        }

        ObjectNode result = json.createObjectNode();
        result.put("target_id", request.targetId());
        result.put("schema_revision", revision(snapshot));
        result.put("observed_at", observedAt.toString());
        result.put("freshness", freshness);
        result.put("origin", "upstream");
        ArrayNode tables = result.putArray("tables");
        for (TableInfo table : wanted(catalog, request)) {
            tables.add(table(table));
        }
        return result;
    }

    @Transactional(readOnly = true)
    public SchemaCompatibilityResponse compatibility(SchemaCompatibilityRequest request) {
        UUID connectionId = connectionId(request.targetId());
        int baselineVersion = versionNumber(request.baselineSchemaRevision());
        versionNumber(request.schemaRevision());
        var relations = request.relations();
        if (relations == null || relations.isEmpty() || relations.stream().anyMatch(relation -> relation == null
                || relation.schemaName() == null || relation.schemaName().isBlank()
                || relation.table() == null || relation.table().isBlank())
                || new HashSet<>(relations).size() != relations.size()) {
            throw RewriteKnowledgeException.invalid("확인된 참조 테이블이 필요합니다.");
        }
        var latest = snapshots.findLatest(connectionId).orElseThrow(RewriteKnowledgeException::schemaNotFound);
        if (!revision(latest).equals(request.schemaRevision())) {
            throw RewriteKnowledgeException.schemaRevisionChanged();
        }
        var baseline = snapshots.findByConnectionIdAndVersion(connectionId, baselineVersion)
                .orElseThrow(RewriteKnowledgeException::schemaNotFound);
        SchemaCatalog previous = json.readValue(baseline.getSnapshotJson(), SchemaCatalog.class);
        SchemaCatalog current = json.readValue(latest.getSnapshotJson(), SchemaCatalog.class);
        boolean compatible = relations.stream().allMatch(relation -> {
            var oldTable = previous.find(relation.schemaName(), relation.table());
            var newTable = current.find(relation.schemaName(), relation.table());
            return oldTable.isPresent() && newTable.isPresent() && sameStructure(oldTable.get(), newTable.get());
        });
        return new SchemaCompatibilityResponse(request.targetId(), request.schemaRevision(),
                request.baselineSchemaRevision(), relations, compatible);
    }

    private static boolean sameStructure(TableInfo baseline, TableInfo current) {
        return baseline.columns() != null && current.columns() != null
                && baseline.columns().stream().map(SchemaLookupService::columnShape).toList()
                   .equals(current.columns().stream().map(SchemaLookupService::columnShape).toList())
                && baseline.primaryKey() != null && baseline.primaryKey().equals(current.primaryKey())
                && baseline.uniqueKeys() != null && current.uniqueKeys() != null
                && new HashSet<>(baseline.uniqueKeys()).equals(new HashSet<>(current.uniqueKeys()))
                && baseline.foreignKeys() != null && current.foreignKeys() != null
                && new HashSet<>(baseline.foreignKeys()).equals(new HashSet<>(current.foreignKeys()))
                && baseline.constraintDefinitions() != null && current.constraintDefinitions() != null
                && new HashSet<>(baseline.constraintDefinitions()).equals(new HashSet<>(current.constraintDefinitions()));
    }

    private record ColumnShape(String name, String type, boolean nullable, String defaultValue) {}

    private static ColumnShape columnShape(ColumnInfo column) {
        return new ColumnShape(column.name(), column.type(), column.nullable(), column.defaultValue());
    }

    private static int versionNumber(String revision) {
        if (revision != null && revision.matches("v[1-9][0-9]{0,9}")) {
            try {
                return Integer.parseInt(revision.substring(1));
            } catch (NumberFormatException ignored) {
                // Out-of-range values cannot identify a stored snapshot.
            }
        }
        throw RewriteKnowledgeException.invalid("스키마 리비전은 v{버전} 형식이어야 합니다.");
    }

    /** "default"는 설정 파일의 대상 DB(연결 ID 없음), 그 밖에는 등록된 연결 ID */
    static UUID connectionId(String targetId) {
        if (targetId == null || targetId.isBlank()) {
            throw RewriteKnowledgeException.invalid("target_id가 필요합니다.");
        }
        if (TargetConnectionResolver.DEFAULT_TARGET_ID.equals(targetId)) {
            return null;
        }
        try {
            return UUID.fromString(targetId);
        } catch (IllegalArgumentException e) {
            throw RewriteKnowledgeException.schemaNotFound();
        }
    }

    static List<TableInfo> wanted(SchemaCatalog catalog, SchemaLookupRequest request) {
        Set<TableInfo> found = new LinkedHashSet<>();
        Set<String> resolvedNames = new HashSet<>();
        for (SchemaLookupRequest.Relation r : nullSafe(request.relations())) {
            if (r != null && r.schemaName() != null && r.table() != null) {
                resolvedNames.add(r.table());
                catalog.find(r.schemaName(), r.table()).ifPresent(found::add);
            }
        }
        for (String keyword : nullSafe(request.keywords())) {
            int dot = keyword == null ? -1 : keyword.lastIndexOf('.');
            if (dot < 0) {
                continue;
            }
            String schema = keyword.substring(0, dot);
            String name = keyword.substring(dot + 1);
            if (schema.isEmpty() && resolvedNames.contains(name)) {
                continue;
            }
            (schema.isEmpty()
                    ? catalog.find(DEFAULT_SCHEMA, name).or(() -> catalog.find(null, name))
                    : catalog.find(schema, name)).ifPresent(found::add);
        }
        return new ArrayList<>(found);
    }

    private ObjectNode table(TableInfo table) {
        ObjectNode node = json.createObjectNode();
        node.put("schema_name", table.schema());
        node.put("table", table.name());
        ArrayNode columns = node.putArray("columns");
        for (ColumnInfo column : table.columns()) {
            columns.addObject().put("name", column.name()).put("data_type", column.type())
                    .put("nullable", column.nullable());
        }
        ArrayNode unique = node.putArray("unique_keys");
        if (table.primaryKey() != null && !table.primaryKey().isEmpty()) {
            unique.add(json.valueToTree(table.primaryKey()));
        }
        for (List<String> key : nullSafe(table.uniqueKeys())) {
            unique.add(json.valueToTree(key));
        }
        ArrayNode indexes = node.putArray("indexes");
        for (IndexInfo index : nullSafe(table.indexes())) {
            if (index.definition() != null) {
                indexes.add(index.definition());
            }
        }
        return node;
    }

    private static <T> List<T> nullSafe(List<T> list) {
        return list == null ? List.of() : list;
    }
}
