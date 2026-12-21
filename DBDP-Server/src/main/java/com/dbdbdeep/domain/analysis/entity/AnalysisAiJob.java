package com.dbdbdeep.domain.analysis.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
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

/** 분석 1건이 맡긴 AI 에이전트 작업(접수 id, 상태, 끝난 뒤 응답 원문) */
@Entity
@Table(name = "analysis_ai_job")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class AnalysisAiJob {

    @Id
    @Column(name = "analysis_id")
    private UUID analysisId;

    @Column(nullable = false, length = 30)
    private String agent;

    @Column(name = "external_id", nullable = false, length = 100)
    private String externalId;

    @Column(nullable = false, length = 20)
    private String status;

    /** 도구 세션의 대상 id. 보고서 entry.target_id로 쓴다(에이전트 원본과 같아야 함) */
    @Column(name = "target_id", length = 100)
    private String targetId;

    /** staging / production */
    @Column(length = 20)
    private String environment;

    @Column(name = "error_code", length = 50)
    private String errorCode;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "result_json")
    private String resultJson;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    /** 접수 직후 */
    public static AnalysisAiJob submitted(UUID analysisId, String agent, String externalId, String status,
                                          String targetId, String environment) {
        AnalysisAiJob job = new AnalysisAiJob();
        job.analysisId = analysisId;
        job.agent = agent;
        job.externalId = externalId;
        job.status = status;
        job.targetId = targetId;
        job.environment = environment;
        return job;
    }

    /** 상태 갱신. resultJson은 끝났을 때만 */
    public void update(String status, String errorCode, String resultJson) {
        this.status = status;
        if (errorCode != null) {
            this.errorCode = errorCode;
        }
        if (resultJson != null) {
            this.resultJson = resultJson;
        }
    }
}
