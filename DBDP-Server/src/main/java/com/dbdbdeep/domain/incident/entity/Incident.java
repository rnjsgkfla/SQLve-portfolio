package com.dbdbdeep.domain.incident.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.annotations.UpdateTimestamp;
import org.hibernate.type.SqlTypes;

/** 운영 진단과 Monitoring Agent 작업. 사용자 신고(USER) 또는 자동 감지 장애(AUTO, #109) */
@Entity
@Table(name = "incident")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Incident {

    public static final String SOURCE_USER = "USER";
    public static final String SOURCE_AUTO = "AUTO";
    /** 자동 감지 장애의 requested_by */
    public static final String SYSTEM = "system";

    @Id
    private UUID id;

    @Column(nullable = false, updatable = false)
    private String symptom;

    @Column(name = "sql_text", updatable = false)
    private String sqlText;

    @Column(length = 20, updatable = false)
    private String severity;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private IncidentStatus status;

    @Column(name = "requested_by", nullable = false, length = 20, updatable = false)
    private String requestedBy;

    @Column(name = "agent_id", length = 100)
    private String agentId;

    @Column(name = "agent_status", length = 20)
    private String agentStatus;

    @Column(name = "error_code", length = 50)
    private String errorCode;

    @Column(name = "error_message")
    private String errorMessage;

    @Column(name = "target_id", length = 100)
    private String targetId;

    @Column(length = 20)
    private String environment;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "result_json")
    private String resultJson;

    /** 진단 대상 등록 연결. 자동 장애는 감지 행을 연 뒤 진단 접수 때 연결을 기록한다. */
    @Column(name = "connection_id")
    private UUID connectionId;

    /** USER · AUTO */
    @Column(nullable = false, length = 10, updatable = false)
    private String source = SOURCE_USER;

    /** Monitoring에 보낸 경보(alert) 원문 */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "alert_json")
    private String alertJson;

    /** 감지 규칙(쉼표 구분) */
    @Column(length = 200)
    private String rules;

    @Column(name = "detected_at")
    private Instant detectedAt;

    @Column(name = "last_seen_at")
    private Instant lastSeenAt;

    @Column(name = "resolved_at")
    private Instant resolvedAt;

    /** 감지 순간 증거 */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "evidence_json")
    private String evidenceJson;

    /** 진단을 부르지 않은 이유 */
    @Column(name = "diagnosis_note", length = 200)
    private String diagnosisNote;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    /** 에이전트에 접수된 직후 */
    public static Incident submitted(UUID id, String symptom, String sqlText, String severity, String requestedBy,
                                     String agentId, String agentStatus, String targetId, String environment) {
        Incident i = new Incident();
        i.id = id;
        i.symptom = symptom;
        i.sqlText = sqlText;
        i.severity = severity;
        i.requestedBy = requestedBy;
        i.agentId = agentId;
        i.agentStatus = agentStatus;
        i.targetId = targetId;
        i.environment = environment;
        i.status = IncidentStatus.RUNNING;
        return i;
    }

    public Incident connection(UUID connectionId) {
        this.connectionId = connectionId;
        return this;
    }

    /** 자동 감지로 연 장애. 진단 접수 전(상태는 접수 결과에 따라 submittedToAgent 또는 skipped로 정한다) */
    public static Incident detected(UUID id, String summary, String severity, String rules, String alertJson,
                                    String evidenceJson, Instant at, String targetId, String environment) {
        Incident i = new Incident();
        i.id = id;
        i.source = SOURCE_AUTO;
        i.symptom = summary;
        i.severity = severity;
        i.requestedBy = SYSTEM;
        i.rules = rules;
        i.alertJson = alertJson;
        i.evidenceJson = evidenceJson;
        i.detectedAt = at;
        i.lastSeenAt = at;
        i.targetId = targetId;
        i.environment = environment;
        i.status = IncidentStatus.SKIPPED;
        return i;
    }

    /** 자동 장애의 진단을 접수함 */
    public void submittedToAgent(String agentId, String agentStatus, String targetId, String environment) {
        this.agentId = agentId;
        this.agentStatus = agentStatus;
        this.targetId = targetId;
        this.environment = environment;
        this.status = IncidentStatus.RUNNING;
        this.diagnosisNote = null;
    }

    /** 자동 장애의 진단을 부르지 않음 */
    public void skipped(String note) {
        this.status = IncidentStatus.SKIPPED;
        this.diagnosisNote = note;
    }

    /** 이상이 이어짐. 새로 걸린 규칙은 덧붙인다(진단은 다시 부르지 않음) */
    public void seen(Instant at, java.util.Collection<String> firing, String severity) {
        this.lastSeenAt = at;
        java.util.LinkedHashSet<String> all = new java.util.LinkedHashSet<>(ruleList());
        all.addAll(firing);
        this.rules = String.join(",", all);
        if ("critical".equals(severity)) {
            this.severity = severity;
        }
    }

    /** 회복 */
    public void resolved(Instant at) {
        this.resolvedAt = at;
    }

    public boolean auto() {
        return SOURCE_AUTO.equals(source);
    }

    public java.util.List<String> ruleList() {
        return rules == null || rules.isBlank() ? java.util.List.of() : java.util.List.of(rules.split(","));
    }

    public void agentStatus(String status) {
        this.agentStatus = status;
    }

    /** 에이전트가 끝남(done·failed·cancelled). 원문을 남긴다 */
    public void finished(IncidentStatus status, String agentStatus, String errorCode, String errorMessage,
                         String resultJson) {
        this.status = status;
        this.agentStatus = agentStatus;
        this.errorCode = errorCode;
        this.errorMessage = errorMessage;
        if (resultJson != null) {
            this.resultJson = resultJson;
        }
    }
}
