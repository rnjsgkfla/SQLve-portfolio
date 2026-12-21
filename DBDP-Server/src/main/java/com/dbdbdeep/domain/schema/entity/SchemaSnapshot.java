package com.dbdbdeep.domain.schema.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** 대상 DB 스키마 수집 결과 1회분. 연결마다 수집할 때마다 version이 1씩 늘어난다 */
@Entity
@Table(name = "schema_snapshot")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class SchemaSnapshot {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /** 등록한 연결. null이면 설정 파일의 기본 대상 DB */
    @Column(name = "connection_id", updatable = false)
    private UUID connectionId;

    @Column(nullable = false, updatable = false)
    private int version;

    @Column(name = "server_version", nullable = false, length = 100, updatable = false)
    private String serverVersion;

    @Column(name = "table_count", nullable = false, updatable = false)
    private int tableCount;

    /** SchemaCatalog JSON */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "snapshot_json", nullable = false, updatable = false)
    private String snapshotJson;

    @CreationTimestamp
    @Column(name = "collected_at", nullable = false, updatable = false)
    private Instant collectedAt;

    public static SchemaSnapshot of(UUID connectionId, int version, String serverVersion, int tableCount, String snapshotJson) {
        SchemaSnapshot snapshot = new SchemaSnapshot();
        snapshot.connectionId = connectionId;
        snapshot.version = version;
        snapshot.serverVersion = serverVersion;
        snapshot.tableCount = tableCount;
        snapshot.snapshotJson = snapshotJson;
        return snapshot;
    }
}
