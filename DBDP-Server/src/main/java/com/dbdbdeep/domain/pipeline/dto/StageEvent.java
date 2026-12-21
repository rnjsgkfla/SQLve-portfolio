package com.dbdbdeep.domain.pipeline.dto;

import com.dbdbdeep.domain.pipeline.entity.AnalysisStage;
import com.dbdbdeep.domain.pipeline.entity.AnalysisStageLog;
import com.dbdbdeep.domain.pipeline.entity.StageStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.UUID;

/** SSE로 보내는 단계 이벤트(계획 5.5절) */
@Schema(description = "단계 이벤트. 종료 조건: status=FAILED(REPORT 단계 제외) 또는 stage=DONE·status=DONE")
public record StageEvent(
        @Schema(description = "분석 ID") UUID analysisId,
        @Schema(description = "단계 순서 1~6") int seq,
        @Schema(description = "INPUT_RECEIVED → PLAN_ESTIMATED → PLAN_MEASURED → DIAGNOSIS → VERIFICATION → DONE") AnalysisStage stage,
        @Schema(description = "STARTED · DONE · SKIPPED · FAILED") StageStatus status,
        @Schema(description = "건너뜀·실패 이유 등") String message,
        @Schema(description = "이벤트 시각(시작 또는 종료)") OffsetDateTime at
) {

    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    /** 단계 로그의 현재 상태로 이벤트 생성 */
    /** 메시지만 바꾼 사본(응답에서 상수를 가릴 때) */
    public StageEvent withMessage(String newMessage) {
        return new StageEvent(analysisId, seq, stage, status, newMessage, at);
    }

    public static StageEvent from(AnalysisStageLog log) {
        Instant at = log.getFinishedAt() != null ? log.getFinishedAt() : log.getStartedAt();
        return new StageEvent(log.getAnalysisId(), log.getSeq(), log.getStage(), log.getStatus(),
                log.getMessage(), OffsetDateTime.ofInstant(at, SEOUL));
    }

    /**
     * 이 이벤트 뒤에는 더 보낼 것이 없음: 완료(DONE 단계 DONE) 또는 실패.
     * 보고서 단계의 FAILED는 제외한다(#152): 보고서가 실패해도 분석은 이어서 DONE으로 끝난다
     */
    public boolean terminal() {
        return (status == StageStatus.FAILED && stage != AnalysisStage.REPORT)
                || (stage == AnalysisStage.DONE && status == StageStatus.DONE);
    }

    /** 중복 제거 키 (seq, status) */
    public String key() {
        return seq + ":" + status;
    }

    /** 전송 순서: seq 순, 같은 단계는 STARTED가 먼저(끝난 상태가 뒤) */
    public int order() {
        return order(seq, status);
    }

    /** SSE id. 재연결 시 브라우저가 Last-Event-ID로 돌려준다 */
    public String eventId() {
        return seq + "-" + status;
    }

    /** Last-Event-ID를 전송 순서로 바꾼다. 형식이 틀리면 -1(처음부터) */
    public static int orderOf(String eventId) {
        if (eventId == null || eventId.isBlank()) {
            return -1;
        }
        try {
            String[] parts = eventId.trim().split("-", 2);
            return order(Integer.parseInt(parts[0]), StageStatus.valueOf(parts[1]));
        } catch (RuntimeException e) {
            return -1;
        }
    }

    private static int order(int seq, StageStatus status) {
        return seq * 2 + (status == StageStatus.STARTED ? 0 : 1);
    }
}
