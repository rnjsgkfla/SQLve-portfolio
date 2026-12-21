package com.dbdbdeep.domain.erdmap.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;

/** ERD 병목 맵: 이 연결에서 실측한 쿼리들의 실행계획을 테이블·조인 단위로 모은 값 */
@Schema(description = "ERD 병목 맵")
public record ErdMap(
        String database,
        @Schema(description = "슬로우 기준(ms)") long slowThresholdMs,
        @Schema(description = "실측한 서로 다른 SQL 수") int registeredQueries,
        int slowQueries,
        @Schema(description = "개선 필요 쿼리 수: 판정이 FIX·OPS_ACTION인 서로 다른 SQL(서비스 선택 화면 issueQueryCount와 같은 기준, 집계 기간 안)") int issueQueries,
        @Schema(description = "집계 기간(일). 이 기간 안의 분석·실측만 센다") int windowDays,
        EdgeLegend edgeLegend,
        @Schema(description = "지도에 그릴 테이블(#169): 슬로우 시간 상위 10개. 11·12위가 10위의 90% 이상이면 최대 12개. "
                + "슬로우 테이블이 10개보다 적으면 슬로우 쿼리 수·실측 쿼리 수·크기 순으로 채운다. 이름 순") List<Table> nodes,
        @Schema(description = "nodes에 있는 테이블끼리의 조인만") List<Join> edges,
        @Schema(description = "스키마에는 있지만 실측한 쿼리에 나오지 않은 테이블") List<String> hiddenTables,
        @Schema(description = "실측한 쿼리에 나오지만 상위에 들지 못해 nodes에서 뺀 테이블(이름 순). 화면의 '기타 N'") List<String> otherTables,
        @Schema(description = "DB 지도 상단 요약(최신 스키마 스냅샷 기준). 스냅샷이 없으면 null", nullable = true) Summary summary
) {

    @Schema(name = "ErdMapSummary", description = "최신 스키마 스냅샷 전체(실측에 안 나온 테이블 포함)의 합계")
    public record Summary(
            @Schema(description = "스키마 스냅샷 버전") int schemaVersion,
            @Schema(description = "스냅샷 수집 시각") OffsetDateTime collectedAt,
            int tables,
            @Schema(description = "인덱스·TOAST 포함 전체 크기 합(byte)") long totalBytes,
            @Schema(description = "예상 행 수 합(ANALYZE 전 테이블은 빠짐)") long rows,
            int indexes) {
    }

    @Schema(description = "조인 선 단계: 슬로우 조인 high회 이상 / mid회 이상 / 그 미만")
    public record EdgeLegend(int high, int mid) {
    }

    public record Table(
            String id,
            @Schema(nullable = true) Long rows,
            long bytes,
            @Schema(description = "shared_buffers 대비 크기") double memoryRatio,
            @Schema(description = "fact · dimension (FK 개수로 추정)") String role,
            int registeredQueries,
            int slowQueries,
            @Schema(description = "시간 초과 쿼리 수. 실측값이 없어 지금은 항상 0") int timeoutQueries,
            @Schema(description = "슬로우 쿼리에서 이 테이블을 읽은 노드의 자기 시간 합(초)") double slowTimeSec,
            double slowTimeShare,
            @Schema(nullable = true) OffsetDateTime lastAnalyze,
            double deadTupleRatio,
            @Schema(description = "자기 시간이 큰 순서, 최대 3개") List<Pattern> patterns,
            @Schema(description = "실행 시간이 긴 순서, 최대 10개") List<SlowQuery> relatedSlowQueries,
            @Schema(description = "인덱스 수(스키마 스냅샷 기준). 스냅샷에 없으면 0") int indexes,
            @Schema(description = "지금 이 테이블의 락을 기다리는 세션 수. 0보다 크면 다른 세션을 막는 락이 이 테이블에 있다(진한 테두리)") int lockWaiters,
            @Schema(description = "지금 이 테이블에 락을 보유한 세션 수(락 아이콘). 일반 읽기·쓰기 락은 빼고, 강한 락(SHARE UPDATE EXCLUSIVE 이상)이거나 다른 세션을 막고 있는 락만 센다") int lockHolders) {
    }

    public record Pattern(@Schema(description = "PlanWarning 코드") String code, String text, List<String> queries) {
    }

    @Schema(name = "ErdSlowQuery")
    public record SlowQuery(String query, double seconds, @Schema(description = "ok · timeout · error") String status,
                            @Schema(description = "전환용 원문(#69). 프론트가 sqlRef로 바꾸면 삭제한다. 새 코드는 쓰지 않는다", deprecated = true) String sql,
                            @Schema(description = "patterns 번호(1부터)") List<Integer> patterns,
                            @Schema(description = "상수를 가린 문장") String maskedSql,
                            @Schema(description = "이 SQL의 마지막 실측 분석. 결과 보기용") UUID analysisId,
                            @Schema(description = "다시 분석할 때 POST /api/analyses에 sql 대신 보내는 참조(a_<analysisId>)") String sqlRef) {
    }

    public record Join(
            String source, String target, boolean fk,
            List<String> fkColumns,
            int joinQueries, int slowJoinQueries,
            @Schema(description = "가장 큰 행 수 추정 오차(배). 1이면 정확") double maxQError,
            @Schema(nullable = true) Worst worst,
            @Schema(description = "최대 3개. 상수는 가린다(#69)") List<String> conditions) {
    }

    public record Worst(String query, String node) {
    }
}
