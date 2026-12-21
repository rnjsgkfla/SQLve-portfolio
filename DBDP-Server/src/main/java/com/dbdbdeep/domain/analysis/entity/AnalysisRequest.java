package com.dbdbdeep.domain.analysis.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

/** 분석 요청 1건. 사용자가 넣은 SQL과 진행 상태를 담는다. */
@Entity
@Table(name = "analysis_request")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class AnalysisRequest {

    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private UUID id;

    /** 분석한 DB 연결. null이면 기본 대상 DB이거나 연결이 삭제됨 */
    @Column(name = "connection_id", updatable = false)
    private UUID connectionId;

    @Column(name = "sql_text", nullable = false)
    private String sqlText;

    /** 쿼리 개선 방향(선택, #163). AI가 판단 근거로 쓴다 */
    @Column(updatable = false)
    private String intent;

    /** 분석 SQL 창에서 입력한 보고서 제목(선택, #163). 보고서로 내보낼 때 제목을 비우면 이 값을 쓴다 */
    @Column(length = 200, updatable = false)
    private String title;

    /** 요청한 직원 사번. 로그인 도입 전 분석은 null */
    @Column(name = "requested_by", length = 20, updatable = false)
    private String requestedBy;

    @Column(name = "sql_hash", nullable = false, length = 64)
    private String sqlHash;

    /** 대시보드·ERD의 참조(sqlRef)로 만든 분석. 상세·실행계획·보고서 응답에서 상수를 가린다(#69) */
    @Column(name = "sql_masked", nullable = false, updatable = false)
    private boolean sqlMasked;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private AnalysisStatus status;

    @Column(name = "error_message")
    private String errorMessage;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    private AnalysisRequest(UUID connectionId, String sqlText, String intent, String requestedBy, boolean sqlMasked) {
        this.connectionId = connectionId;
        this.sqlMasked = sqlMasked;
        this.requestedBy = requestedBy;
        this.intent = intent;
        this.sqlText = sqlText;
        this.sqlHash = sha256(sqlText);
        this.status = AnalysisStatus.PENDING;
    }

    /** 새 분석 요청을 PENDING 상태로 만든다. */
    public static AnalysisRequest create(UUID connectionId, String sqlText) {
        return create(connectionId, sqlText, null);
    }

    /** 개선 방향(intent)까지 담아 PENDING 상태로 만든다. intent는 비우면 null */
    public static AnalysisRequest create(UUID connectionId, String sqlText, String intent) {
        return create(connectionId, sqlText, intent, null);
    }

    /** 요청자(사번)까지 담아 PENDING 상태로 만든다 */
    public static AnalysisRequest create(UUID connectionId, String sqlText, String intent, String requestedBy) {
        return create(connectionId, sqlText, intent, requestedBy, false);
    }

    /** 응답에서 SQL을 가릴지(sqlRef로 만든 분석)까지 담아 PENDING 상태로 만든다 */
    public static AnalysisRequest create(UUID connectionId, String sqlText, String intent, String requestedBy,
                                         boolean sqlMasked) {
        return new AnalysisRequest(connectionId, sqlText, intent == null || intent.isBlank() ? null : intent.strip(),
                requestedBy, sqlMasked);
    }

    /** 보고서 제목을 붙인다(비우면 null, 200자에서 자름). 저장 전에만 부른다 */
    public AnalysisRequest titled(String title) {
        String t = title == null ? null : title.strip();
        this.title = t == null || t.isEmpty() ? null : t.length() > TITLE_MAX ? t.substring(0, TITLE_MAX) : t;
        return this;
    }

    /** 보고서 제목 최대 길이(V30) */
    public static final int TITLE_MAX = 200;

    /**
     * 이 사람에게 보여 줄 때 SQL 상수를 가려야 하는지(#69). sqlRef로 만든 분석이거나, 분석을 만든 본인이 아니면 가린다.
     * viewer가 null이면(로그인 정보 없음) 가린다.
     */
    public boolean maskedFor(String viewer) {
        return sqlMasked || viewer == null || !viewer.equals(requestedBy);
    }

    public void start() {
        this.status = AnalysisStatus.RUNNING;
    }

    public void complete() {
        this.status = AnalysisStatus.DONE;
        this.errorMessage = null;
    }

    /** 사용자 취소로 끝냄 */
    public void cancel(String message) {
        this.status = AnalysisStatus.CANCELLED;
        this.errorMessage = message;
    }

    /** 아직 끝나지 않았는지(취소할 수 있는지) */
    public boolean isActive() {
        return status == AnalysisStatus.PENDING || status == AnalysisStatus.RUNNING;
    }

    public void fail(String errorMessage) {
        this.status = AnalysisStatus.FAILED;
        this.errorMessage = errorMessage;
    }

    private static String sha256(String text) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256을 사용할 수 없습니다", e);
        }
    }
}
