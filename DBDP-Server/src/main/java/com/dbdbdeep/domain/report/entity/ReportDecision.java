package com.dbdbdeep.domain.report.entity;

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

/** 보고서 요청·취소·결정 이력 1건 */
@Entity
@Table(name = "report_decision")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ReportDecision {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "report_id", nullable = false, updatable = false)
    private UUID reportId;

    @Column(name = "actor_no", nullable = false, length = 20, updatable = false)
    private String actorNo;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20, updatable = false)
    private DecisionChoice choice;

    @Column(length = 1000, updatable = false)
    private String comment;

    @Column(name = "report_version", nullable = false, updatable = false)
    private int reportVersion;

    @Column(name = "target_hash", length = 80, updatable = false)
    private String targetHash;

    @Column(name = "decided_at", nullable = false, updatable = false)
    private Instant decidedAt;

    /** APPROVE에서 승인한 후보 ID(#260). 그 밖의 결정은 null */
    @Column(name = "candidate_id", length = 20, updatable = false)
    private String candidateId;

    public static ReportDecision of(UUID reportId, String actorNo, DecisionChoice choice, String comment,
                                    int reportVersion, String targetHash, Instant decidedAt) {
        ReportDecision d = new ReportDecision();
        d.reportId = reportId;
        d.actorNo = actorNo;
        d.choice = choice;
        d.comment = comment;
        d.reportVersion = reportVersion;
        d.targetHash = targetHash;
        d.decidedAt = decidedAt;
        return d;
    }

    public static ReportDecision of(UUID reportId, String actorNo, DecisionChoice choice, String comment,
                                    int reportVersion, String targetHash, Instant decidedAt, String candidateId) {
        ReportDecision d = of(reportId, actorNo, choice, comment, reportVersion, targetHash, decidedAt);
        d.candidateId = candidateId;
        return d;
    }
}
