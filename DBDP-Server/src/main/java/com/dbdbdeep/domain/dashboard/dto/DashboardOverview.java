package com.dbdbdeep.domain.dashboard.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;

/** 대시보드 화면 지표 묶음. 화면이 그대로 쓰는 문구를 담는다 */
@Schema(description = "대시보드 지표", requiredProperties = {"database", "measuredAt", "rangeLabel", "stats", "responseTime", "traffic", "slowQueries", "lockWaits", "spikeCauses"})
public record DashboardOverview(
        @Schema(description = "대상 DB 이름") String database,
        @Schema(description = "측정 시각") OffsetDateTime measuredAt,
        String rangeLabel,
        @Schema(description = "오류, 락 대기 세션, 방치된 트랜잭션, 슬로우 쿼리 순서") List<Stat> stats,
        @Schema(description = "평균 응답시간 24시간 추이") Chart responseTime,
        @Schema(description = "QPS·TPS 24시간 추이") Chart traffic,
        @Schema(description = "지금 실행 중인 쿼리 중 오래된 것부터 최대 3개") List<SlowQuery> slowQueries,
        @Schema(description = "락을 쥔 세션과 기다리는 세션") List<LockWait> lockWaits,
        @Schema(description = "차트에서 튄 구간의 원인") List<SpikeCause> spikeCauses
) {

    /** 지표 카드 하나 */
    public record Stat(String label, @Schema(description = "값이 없으면 '-'") String value, String unit, String note) {
    }

    /** 선 차트 하나 */
    public record Chart(
            String title,
            String unit,
            @Schema(description = "세로축 최대값") double max,
            @Schema(description = "세로축 눈금 라벨, 위에서 아래로") List<String> yTicks,
            List<Tick> xTicks,
            @Schema(description = "범례 값 두 열 제목") List<String> legendColumns,
            List<Series> series,
            List<Spike> spikes) {
    }

    public record Tick(String label, @Schema(description = "가로 위치 비율(0~1)") double at) {
    }

    public record Series(
            String id,
            String name,
            @Schema(description = "brand · ink") String tone,
            boolean fill,
            @Schema(description = "오래된 값부터, 간격 일정. 수집이 안 된 구간은 null") List<Double> points,
            @Schema(description = "legendColumns 순서") List<String> legendValues) {
    }

    public record Spike(
            String id,
            String label,
            @Schema(description = "가로 위치 비율(0~1)") double at,
            @Schema(description = "SpikeCause.id") String causeId) {
    }

    @Schema(name = "DashboardSlowQuery")
    public record SlowQuery(
            int pid,
            @Schema(description = "DB 계정") String user,
            @Schema(description = "앱 이름(application_name). 여러 앱이 한 DB 계정을 함께 쓰면 user로는 구분되지 않는다. 설정하지 않았으면 null", nullable = true) String app,
            @Schema(description = "I/O · 락 · CPU. 모르면 null", nullable = true) String cause,
            String duration,
            @Schema(description = "한 줄로 줄인 앞부분") String query,
            @Schema(description = "등록 쿼리 이름. 없으면 null", nullable = true) String queryName,
            @Schema(description = "전환용 원문(#69). 프론트가 sqlRef로 바꾸면 삭제한다. 새 코드는 쓰지 않는다", nullable = true, deprecated = true) String sql,
            @Schema(description = "상수를 가린 전체 문장(따옴표 문자열은 '?', 숫자는 ?)") String maskedSql,
            @Schema(description = "SQL 분석 요청(POST /api/analyses)에 sql 대신 보내는 참조. 30분 유효, 같은 SQL이면 같은 값. "
                    + "유지보수 작업·잘린 원문·조회문이 아니면 null", nullable = true) String sqlRef) {
    }

    public record LockWait(
            int pid,
            @Schema(description = "HOLDING · WAITING") Kind kind,
            @Schema(description = "DB 계정. 쥔 세션 정보를 볼 수 없으면 '-'") String user,
            @Schema(description = "앱 이름(application_name). 여러 앱이 한 DB 계정을 함께 쓰면 user로는 구분되지 않는다. 설정하지 않았으면 null", nullable = true) String app,
            @Schema(description = "테이블 이름. 알 수 없으면 '-'") String table,
            String relation,
            String duration,
            @Schema(description = "이 세션을 막은 세션 pid(pg_blocking_pids). WAITING만 채우고 HOLDING은 빈 배열. "
                    + "WAITING 행의 blockedBy를 따라가면 대기 사슬이 된다") List<Integer> blockedBy,
            @Schema(description = "근본 원인: 아무에게도 막히지 않은 HOLDING 세션이면 true. "
                    + "다른 세션을 기다리면서 락을 쥔 중간 세션은 false") boolean root,
            @Schema(description = "세션 상태(pg_stat_activity.state). 'idle in transaction'이면 트랜잭션을 열어 두고 방치한 세션. "
                    + "볼 권한이 없으면 null", nullable = true) String state) {

        public enum Kind { HOLDING, WAITING }
    }

    /** 튄 구간 원인 */
    public record SpikeCause(
            String id, String title, String range, String rangeLength, String peakNote,
            SpikeSummary summary, List<SpikeChange> changes, List<SpikeQuery> queries) {
    }

    public record SpikeSummary(String metric, String typeBadge, String ratioBadge,
                               String before, String after, String unit, String text) {
    }

    public record SpikeChange(String label, String before, String after,
                              @Schema(nullable = true) String badge, boolean highlight) {
    }

    public record SpikeQuery(
            int rank, String sql,
            @Schema(nullable = true) String fullSql,
            @Schema(nullable = true) String queryName,
            String user, String badge, String shareLabel,
            @Schema(description = "구간에서 차지한 비중(0~1)") double share) {
    }
}
