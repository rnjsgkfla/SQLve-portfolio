package com.dbdbdeep.domain.pipeline.entity;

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

/**
 * 분석 단계 하나의 진행 기록. 단계마다 한 행이고, STARTED로 만든 뒤 끝나면 상태를 바꾼다.
 *
 * <p>분석 ID만 값으로 들고 있다. 참조 무결성은 DB의 FK가 지킨다.
 */
@Entity
@Table(name = "analysis_stage_log")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class AnalysisStageLog {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "analysis_id", nullable = false, updatable = false)
    private UUID analysisId;

    @Column(nullable = false, updatable = false)
    private int seq;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 30, updatable = false)
    private AnalysisStage stage;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10)
    private StageStatus status;

    private String message;

    @Column(name = "started_at", nullable = false, updatable = false)
    private Instant startedAt;

    @Column(name = "finished_at")
    private Instant finishedAt;

    /** 단계를 STARTED 상태로 시작한다. */
    public static AnalysisStageLog start(UUID analysisId, AnalysisStage stage) {
        AnalysisStageLog log = new AnalysisStageLog();
        log.analysisId = analysisId;
        log.stage = stage;
        log.seq = stage.getSeq();
        log.status = StageStatus.STARTED;
        log.startedAt = Instant.now();
        return log;
    }

    public void finish(StageStatus status, String message) {
        if (status == StageStatus.STARTED) {
            throw new IllegalArgumentException("끝난 단계의 상태는 STARTED일 수 없습니다");
        }
        this.status = status;
        this.message = message;
        this.finishedAt = Instant.now();
    }
}
