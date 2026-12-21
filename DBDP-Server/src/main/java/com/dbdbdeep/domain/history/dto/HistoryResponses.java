package com.dbdbdeep.domain.history.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;

/** 이력 조회 응답(#159). 크기를 줄이려고 구간 합계와 상위 N개만 담는다. SQL은 pg_stat_statements 문장(상수는 $n)만 */
public final class HistoryResponses {

    private HistoryResponses() {
    }

    /** ok: 조회함 · not_collected: 이력을 모으지 않는 대상(설정 파일 대상) · no_match: 이 문장의 수집 기록이 없음 */
    public static final String OK = "ok";
    public static final String NOT_COLLECTED = "not_collected";
    public static final String NO_MATCH = "no_match";

    @Schema(description = "조회 구간과 묶음 크기")
    public record Range(Instant from, Instant to, int bucketMinutes) {
    }

    @Schema(description = "그 구간에 1분 수집이 돈 분 수. expectedMinutes보다 많이 적으면 수집이 멈췄던 것(앱 재시작, 연결 오류)")
    public record Coverage(int sampledMinutes, int expectedMinutes) {
    }

    @Schema(description = "실행 추이 한 묶음. 실행 기록이 없는 묶음은 빠진다")
    public record Bucket(Instant start, long calls, Double meanMs, long blksRead, long blksHit) {
    }

    @Schema(description = "구간 실행 합계와 묶음별 추이")
    public record Execution(long calls, double totalMs, Double meanMs, long blksRead, long blksHit,
                            @Schema(description = "실행 기록이 있는 분 수") int activeMinutes,
                            List<Bucket> buckets,
                            @Schema(description = "평균 시간이 가장 긴 묶음") Bucket slowest) {
    }

    @Schema(description = "막은 세션. queryId는 막은 세션의 마지막 쿼리다(idle in transaction이면 락을 잡은 문장이 아닐 수 있다)")
    public record Blocker(Integer pid, Long queryId, String query, String username, String state, Long maxXactMs) {
    }

    @Schema(description = "락 대기 한 번(같은 세션이 이어서 기다린 15초 표본들)")
    public record LockEpisode(Instant start, Instant lastSeen, int pid, String username, Long queryId, String query,
                              String relation, String lockType, List<String> lockModes, double maxWaitMs, int samples,
                              List<Blocker> blockers) {
    }

    @Schema(description = "락 대기 요약과 오래 기다린 상위 대기")
    public record LockWaits(int samples, int episodes, double maxWaitMs,
                            @Schema(description = "표본이 많아 최근 것만 읽음") boolean truncated,
                            List<LockEpisode> top) {
    }

    @Schema(description = "쿼리 기준 이력")
    public record QueryHistory(String status, String message, Range range, Coverage coverage,
                               @Schema(description = "같은 문장의 queryid(상수 실행·바인드 실행)") List<Long> queryIds,
                               String query,
                               @Schema(description = "watched: 분석 뒤로 매분 남김 · top_only: 지표별 상위 10개에 든 분만 남음")
                               String tracking,
                               Instant watchedSince, Execution execution,
                               @Schema(description = "이 쿼리가 락을 기다린 기록") LockWaits waited,
                               @Schema(description = "이 쿼리(막은 세션의 마지막 쿼리)가 다른 세션을 막은 기록") LockWaits blocked) {
    }

    @Schema(description = "테이블 활동 한 묶음(누적값의 차이). 값이 모두 0인 묶음은 빠진다")
    public record ActivityBucket(Instant start, long seqScan, long idxScan, long inserted, long updated, long deleted) {
    }

    @Schema(description = "그 시각 값(누적이 아님)")
    public record Latest(Instant at, long deadTuples, long modifiedSinceAnalyze, Instant analyzedAt, long sizeBytes) {
    }

    @Schema(description = "테이블 활동 합계와 묶음별 추이")
    public record Activity(long seqScan, long idxScan, long inserted, long updated, long deleted,
                           @Schema(description = "수집 기록이 없거나 통계가 초기화돼 계산하지 못한 묶음 수") int gapBuckets,
                           List<ActivityBucket> buckets, Latest latest) {
    }

    @Schema(description = "그 테이블을 쓰는 쿼리")
    public record TableQuery(long queryId, String query,
                             @Schema(description = "select · update · alter 등") String command,
                             @Schema(description = "read · write · ddl · other") String kind,
                             @Schema(description = "점검 SQL과 같은 문장") boolean checked,
                             Instant firstSeen, Instant lastSeen,
                             @Schema(description = "구간 안 기록된 호출 수(상위 10개·관심 쿼리일 때만 기록됨, 없으면 null)") Long recordedCalls,
                             Double recordedMeanMs) {
    }

    @Schema(description = "그 테이블을 쓰는 쿼리 목록")
    public record TableQueries(int matched, List<TableQuery> top) {
    }

    @Schema(description = "테이블 하나의 이력")
    public record TableHistory(String table, Activity activity, LockWaits lockWaits, TableQueries queries) {
    }

    @Schema(description = "테이블 기준 이력")
    public record TablesHistory(String status, String message, Range range, Coverage coverage,
                                @Schema(description = "점검 SQL에서 찾은 테이블 이름") List<String> sqlTables,
                                List<TableHistory> tables,
                                @Schema(description = "이력이 없는 이름(테이블이 아니거나 7일 안에 수집되지 않음)") List<String> notFound) {
    }
}
