package com.dbdbdeep.domain.report.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** Durable report boundary, also present when rendering or Rewrite is unavailable. */
@Entity
@Table(name = "report_stage_input")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ReportStageInput {
    @Id
    private UUID id;
    @Column(name = "owner_type", nullable = false, length = 20)
    private String ownerType;
    @Version
    @Column(nullable = false)
    private Long revision;
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "packet_json", nullable = false)
    private String packetJson;

    public static ReportStageInput of(UUID id, String ownerType, String packetJson) {
        var input = new ReportStageInput();
        input.id = id;
        input.ownerType = ownerType;
        input.packetJson = packetJson;
        return input;
    }

    public void update(String packetJson) {
        this.packetJson = packetJson;
    }
}
