package com.dbdbdeep.domain.report.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.LocalDate;
import java.util.List;

/** 튜닝 효과 누적(#177): DBA가 승인한 재작성의 실측 전후 시간 */
@Schema(description = "기간 안에 승인된 재작성 보고서의 효과 요약·날짜별 추이·목록")
public record TuningEffectResponse(
        @Schema(description = "조회 시작일(서울 기준, 포함)") LocalDate from,
        @Schema(description = "조회 끝일(서울 기준, 포함)") LocalDate to,
        Summary summary,
        @Schema(description = "기간의 모든 날짜. 승인이 없는 날은 0") List<Day> days,
        @Schema(description = "승인 시각 최신순") List<Item> items) {

    public record Summary(
            @Schema(description = "승인 건수") int approvedCount,
            @Schema(description = "원본·후보 시간이 모두 있어 효과를 계산한 건수") int measuredCount,
            @Schema(description = "1회 실행당 줄어든 시간 합계(ms). 느려진 건은 음수로 더함") double savedMsTotal,
            @Schema(description = "개선율 평균(%). measuredCount가 0이면 null", nullable = true) Double avgImprovementPct) {
    }

    public record Day(
            LocalDate date,
            @Schema(description = "그날 승인 건수") int approvedCount,
            @Schema(description = "그날 줄어든 시간(ms)") double savedMs,
            @Schema(description = "기간 시작부터 그날까지 누적 승인 건수") int cumulativeCount,
            @Schema(description = "기간 시작부터 그날까지 누적 줄어든 시간(ms)") double cumulativeSavedMs) {
    }

    public record Item(
            String reportId,
            @Schema(description = "RPT-MMDD-NNN") String displayNo,
            String title,
            @Schema(description = "승인 시각(ISO-8601)") String approvedAt,
            @Schema(description = "승인 대상 후보 ID") String candidateId,
            @Schema(description = "원본 실행 시간(ms)", nullable = true) Double originalMs,
            @Schema(description = "후보 실행 시간(ms)", nullable = true) Double candidateMs,
            @Schema(description = "줄어든 시간(ms) = 원본 - 후보", nullable = true) Double savedMs,
            @Schema(description = "개선율(%) = 줄어든 시간 ÷ 원본 × 100", nullable = true) Double improvementPct,
            @Schema(description = "backend(백엔드 EXPLAIN ANALYZE) · agent(Rewrite 에이전트 성능 비교) · null(값 없음)",
                    nullable = true) String source) {
    }
}
