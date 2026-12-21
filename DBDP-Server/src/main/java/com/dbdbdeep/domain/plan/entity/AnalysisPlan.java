package com.dbdbdeep.domain.plan.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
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

/**
 * 분석 1건의 실행계획. 분석마다 종류(kind)별로 하나씩 저장한다. 후보 계획은 후보마다 하나씩(#160).
 *
 * <p>analysis 도메인과 엔티티로 엮지 않도록 분석 ID만 값으로 들고 있다. 참조 무결성은 DB의 FK가 지킨다.
 */
@Entity
@Table(name = "analysis_plan")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class AnalysisPlan {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "analysis_id", nullable = false, updatable = false)
    private UUID analysisId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20, updatable = false)
    private PlanKind kind;

    /** 후보 계획(CANDIDATE_MEASURED)이면 후보 ID("1", "2", ...), 원본 계획이면 빈 문자열(#160) */
    @Column(name = "candidate_id", nullable = false, length = 20, updatable = false)
    private String candidateId = "";

    /** EXPLAIN (FORMAT JSON) 원본. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "plan_json", nullable = false)
    private String planJson;

    /** 화면용 요약값. 변환기(A6)가 채운다. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "summary_json")
    private String summaryJson;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    public static AnalysisPlan of(UUID analysisId, PlanKind kind, String planJson, String summaryJson) {
        return of(analysisId, kind, kind == PlanKind.CANDIDATE_MEASURED ? "1" : "", planJson, summaryJson);
    }

    public static AnalysisPlan of(UUID analysisId, PlanKind kind, String candidateId, String planJson, String summaryJson) {
        AnalysisPlan plan = new AnalysisPlan();
        plan.candidateId = candidateId == null ? "" : candidateId;
        plan.analysisId = analysisId;
        plan.kind = kind;
        plan.planJson = planJson;
        plan.summaryJson = summaryJson;
        return plan;
    }
}
