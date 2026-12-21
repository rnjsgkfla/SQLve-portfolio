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
import org.hibernate.type.SqlTypes;

/**
 * 분석 1건의 AI 결과. AI 응답 형식이 아직 바뀔 수 있어 JSON 문자열 그대로 저장한다.
 * 키는 분석 ID와 같다.
 */
@Entity
@Table(name = "analysis_ai_result")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class AnalysisAiResult {

    @Id
    @Column(name = "analysis_id")
    private UUID analysisId;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "diagnosis_json")
    private String diagnosisJson;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "verification_json")
    private String verificationJson;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    public static AnalysisAiResult of(UUID analysisId, String diagnosisJson, String verificationJson) {
        AnalysisAiResult result = new AnalysisAiResult();
        result.analysisId = analysisId;
        result.diagnosisJson = diagnosisJson;
        result.verificationJson = verificationJson;
        return result;
    }
}
