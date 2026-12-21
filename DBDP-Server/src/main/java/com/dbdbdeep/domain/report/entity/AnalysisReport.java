package com.dbdbdeep.domain.report.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** Report Builder가 만든 보고서 원문. ID·버전·생성 시각은 백엔드가 정해 Builder에 보낸 값이다 */
@Entity
@Table(name = "analysis_report")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class AnalysisReport {

    @Id
    @Column(name = "report_id")
    private UUID reportId;

    /** 분석의 보고서면 분석 id, 운영 진단이면 null */
    @Column(name = "analysis_id", updatable = false)
    private UUID analysisId;

    /** 운영 진단의 보고서면 진단 id */
    @Column(name = "incident_id", updatable = false)
    private UUID incidentId;

    @Column(name = "report_version", nullable = false, updatable = false)
    private int reportVersion;

    @Column(name = "source_type", nullable = false, length = 20)
    private String sourceType;

    @Column(name = "source_id", nullable = false, length = 100)
    private String sourceId;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "report_json", nullable = false)
    private String reportJson;

    @Column(name = "approval_target_hash", length = 80)
    private String approvalTargetHash;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    /** 보고서 화면 제목(내보낼 때 정함) */
    @Column(length = 200)
    private String title;

    /** 표시 번호 RPT-MMDD-NNN */
    @Column(name = "display_no", length = 20)
    private String displayNo;

    /** 화면 상태. 내보내기 전이면 null */
    @jakarta.persistence.Enumerated(jakarta.persistence.EnumType.STRING)
    @Column(length = 20)
    private ReportStatus status;

    /** 내보낸 직원(요청자) 사번 */
    @Column(name = "exported_by", length = 20)
    private String exportedBy;

    @Column(name = "exported_at")
    private Instant exportedAt;

    @Column(name = "requested_at")
    private Instant requestedAt;

    @Column(name = "request_memo", length = 1000)
    private String requestMemo;

    /** 승인 요청 때 고른 후보 ID(#160). 후보가 없는 보고서는 null */
    @Column(name = "selected_candidate_id", length = 20)
    private String selectedCandidateId;

    /** 승인 요청 때 고른 후보 SQL 사본(요청 시점). 승인 대상 기록이다 */
    @Column(name = "selected_candidate_sql")
    private String selectedCandidateSql;

    /** 마지막으로 결정한 DBA 사번 */
    @Column(name = "decided_by", length = 20)
    private String decidedBy;

    @Column(name = "updated_at")
    private Instant updatedAt;

    /** 동시 결정 시 먼저 저장한 쪽만 성공 */
    @jakarta.persistence.Version
    @Column(name = "lock_version", nullable = false)
    private int lockVersion;

    /** 개발자의 "내 보고서"(요청 전)로 올린다 */
    public void export(String title, String displayNo, String employeeNo, Instant now) {
        this.title = title;
        this.displayNo = displayNo;
        this.exportedBy = employeeNo;
        this.exportedAt = now;
        this.status = ReportStatus.DRAFT;
        this.updatedAt = now;
    }

    public boolean exported() {
        return exportedAt != null;
    }

    /** DBA가 결정했는지(보류·반려·승인·조치 불필요·튜닝 시작) */
    public boolean decided() {
        return status != null && status != ReportStatus.DRAFT && !status.waiting();
    }

    /** DBA에게 요청: 후보가 있으면 승인 대기, 없으면 튜닝 대기 */
    public void request(boolean hasCandidate, String memo, Instant now) {
        request(hasCandidate, memo, now, null, null);
    }

    /** 고른 후보(#160)를 승인 대상으로 함께 기록한다. 후보가 없으면 둘 다 null */
    public void request(boolean hasCandidate, String memo, Instant now, String candidateId, String candidateSql) {
        this.selectedCandidateId = candidateId;
        this.selectedCandidateSql = candidateSql;
        this.status = hasCandidate ? ReportStatus.PENDING : ReportStatus.TUNING_REQUESTED;
        this.requestMemo = memo;
        this.requestedAt = now;
        this.updatedAt = now;
    }

    /** DBA가 승인할 후보를 바꾼다(#260). 승인 대상 기록을 그 후보와 결정 시점 SQL 사본으로 덮어쓴다 */
    public void chooseCandidate(String candidateId, String candidateSql) {
        this.selectedCandidateId = candidateId;
        this.selectedCandidateSql = candidateSql;
    }

    /** 결정 전 요청 취소 → 요청 전 */
    public void cancelRequest(Instant now) {
        this.selectedCandidateId = null;
        this.selectedCandidateSql = null;
        this.status = ReportStatus.DRAFT;
        this.requestMemo = null;
        this.requestedAt = null;
        this.updatedAt = now;
    }

    /** DBA 결정 */
    public void decide(DecisionChoice choice, String dbaNo, Instant now) {
        this.status = choice.result();
        this.decidedBy = dbaNo;
        this.updatedAt = now;
    }

    /**
     * 같은 보고서를 다른 source로 다시 만들었을 때(재작성 재시도가 성공해 monitoring·query_check → rewrite) 본문만 바꾼다.
     * 제목·표시 번호·내보낸/요청 시각은 그대로 둔다. 같은 id의 새 객체로 저장하면 내보내기·전달로 올라간 lock_version과
     * 맞지 않아 다시 만들기가 낙관적 잠금 오류로 실패한다. DBA 결정을 기다리는 중이면 바뀐 본문의 후보 유무로 상태를 다시
     * 정한다(후보가 생기면 튜닝 대기 → 승인 대기). DBA가 이미 결정한 보고서는 다시 만들지 않는다(ReportService, #143 리뷰)
     */
    public void replaceContent(String sourceType, String sourceId, String reportJson, String approvalTargetHash,
                               boolean hasCandidate, Instant now) {
        if (decided()) {
            throw new IllegalStateException("DBA가 결정한 보고서의 본문은 바꾸지 않는다: " + reportId);
        }
        if (status != null && status.waiting()) {
            this.status = hasCandidate ? ReportStatus.PENDING : ReportStatus.TUNING_REQUESTED;
        }
        this.sourceType = sourceType;
        this.sourceId = sourceId;
        this.reportJson = reportJson;
        this.approvalTargetHash = approvalTargetHash;
        this.updatedAt = now;
    }

    public static AnalysisReport of(UUID reportId, UUID analysisId, int reportVersion, String sourceType,
                                    String sourceId, String reportJson, String approvalTargetHash, Instant createdAt) {
        return of(reportId, analysisId, null, reportVersion, sourceType, sourceId, reportJson, approvalTargetHash,
                createdAt);
    }

    public static AnalysisReport of(UUID reportId, UUID analysisId, UUID incidentId, int reportVersion,
                                    String sourceType, String sourceId, String reportJson, String approvalTargetHash,
                                    Instant createdAt) {
        AnalysisReport r = new AnalysisReport();
        r.reportId = reportId;
        r.analysisId = analysisId;
        r.incidentId = incidentId;
        r.reportVersion = reportVersion;
        r.sourceType = sourceType;
        r.sourceId = sourceId;
        r.reportJson = reportJson;
        r.approvalTargetHash = approvalTargetHash;
        r.createdAt = createdAt;
        return r;
    }
}
