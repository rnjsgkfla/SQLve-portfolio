package com.dbdbdeep.domain.erdmap.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;

/** ERD 병목맵 선택 테이블 카드(#231). 서비스 운영 연결의 최근 24시간 표본으로 만든다 */
public record TableInsights(
        @Schema(description = "schema.table") String table,
        @Schema(description = "읽은 운영 연결 id. 운영 연결이 없으면 있는 연결") String connectionId,
        @Schema(description = "집계 기간(시간). 24 고정") int windowHours,
        @Schema(description = "구간 시작") Instant from,
        @Schema(description = "구간 끝(요청 시각)") Instant to,
        @Schema(description = "LOCK_WAITING(최근 1분 안에 이 테이블 락을 기다린 세션) · SEQ_SCAN_HEAVY · NEEDS_VACUUM") List<String> badges,
        @Schema(description = "마지막 ANALYZE 시각(수동·자동 중 최근). 모르면 null", nullable = true) Instant lastAnalyzedAt,
        @Schema(description = "DB 부하 비중. 실행 기록이 없으면 null", nullable = true) LoadShare loadShare,
        @Schema(description = "풀스캔 비율. 테이블 표본이 없으면 null", nullable = true) SeqScan seqScan,
        @Schema(description = "잠금 대기") LockWaits lockWaits,
        @Schema(description = "dead tuple. 테이블 표본이 없으면 null", nullable = true) DeadTuples deadTuples) {

    public record LoadShare(
            @Schema(description = "이 테이블을 쓰는 쿼리 실행 시간 ÷ DB 전체 실행 시간(0~1)") double ratio,
            @Schema(description = "이 테이블을 쓰는 쿼리 실행 시간 합(ms)") double execMs,
            @Schema(description = "DB 전체 실행 시간 합(ms)") double totalExecMs) {
    }

    public record SeqScan(
            @Schema(description = "seq ÷ (seq + index). 스캔이 없으면 null", nullable = true) Double ratio,
            long seqScans, long idxScans,
            @Schema(description = "1시간 단위 점(시작 시각 순, 스캔이 없거나 계산하지 못한 시간은 ratio null)") List<Point> points) {
    }

    public record Point(Instant at, @Schema(nullable = true) Double ratio) {
    }

    public record LockWaits(
            @Schema(description = "대기 횟수(같은 세션의 연속 표본은 한 번)") int count,
            @Schema(description = "대기마다 가장 길게 기다린 시간의 합(ms)") double totalWaitMs) {
    }

    public record DeadTuples(long count,
            @Schema(description = "dead ÷ (살아 있는 행 + dead). 행 수를 모르면 null", nullable = true) Double ratio) {
    }
}
