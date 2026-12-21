package com.dbdbdeep.domain.dashboard.controller;

import com.dbdbdeep.domain.dashboard.dto.DashboardOverview;
import com.dbdbdeep.domain.dashboard.dto.QueryStatementView;
import com.dbdbdeep.domain.dashboard.dto.ResponsePoints;
import com.dbdbdeep.domain.dashboard.dto.SessionSnapshotView;
import com.dbdbdeep.domain.dashboard.exception.InvalidRangeException;
import com.dbdbdeep.domain.dashboard.dto.TopQueries;
import com.dbdbdeep.domain.dashboard.service.DashboardService;
import com.dbdbdeep.domain.dashboard.service.QueryPerformanceService;
import com.dbdbdeep.domain.dashboard.service.QueryStatementService;
import com.dbdbdeep.domain.dashboard.service.LiveLoadService;
import com.dbdbdeep.domain.dashboard.service.SessionSnapshotService;
import com.dbdbdeep.domain.monitoring.dto.ResourcesResponse;
import com.dbdbdeep.global.dto.ErrorResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 대시보드 화면. databaseId는 서비스 id(운영 연결을 씀, #183) 또는 등록한 연결의 id(connectionId)다 */
@Tag(name = "Dashboard", description = "대시보드 화면 지표(등록한 연결별)")
@RestController
@RequestMapping("/api/databases/{databaseId}")
public class DashboardController {

    private final DashboardService dashboard;
    private final LiveLoadService liveLoad;
    private final QueryPerformanceService queries;
    private final SessionSnapshotService snapshots;
    private final QueryStatementService statements;
    private final com.dbdbdeep.domain.dbservice.service.ServiceConnectionResolver serviceConnections;

    public DashboardController(DashboardService dashboard, LiveLoadService liveLoad, QueryPerformanceService queries,
                               SessionSnapshotService snapshots, QueryStatementService statements,
                               com.dbdbdeep.domain.dbservice.service.ServiceConnectionResolver serviceConnections) {
        this.statements = statements;
        this.serviceConnections = serviceConnections;
        this.snapshots = snapshots;
        this.dashboard = dashboard;
        this.liveLoad = liveLoad;
        this.queries = queries;
    }

    @Operation(summary = "최근 5분의 부하(응답시간·QPS·TPS)",
            description = "2초 간격. series: response(ms, 그 사이 끝난 SQL의 평균), qps(초당 끝난 SQL), tps(초당 커밋). "
                    + "응답 형식은 /api/monitoring/resources와 같다. 처음 요청하면 수집을 시작하므로 점이 없고, 1분 동안 요청이 없으면 멈춘다. "
                    + "수집이 안 된 구간과 끝난 SQL이 없는 구간의 response는 점이 없다(0으로 채우지 않음)")
    @ApiResponse(responseCode = "200", description = "조회 성공")
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND · DASHBOARD_METRICS_NOT_FOUND(pg_stat_statements 없음)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "503", description = "TARGET_DB_UNAVAILABLE · MASTER_KEY_MISSING", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/metrics/live")
    public ResourcesResponse live(@PathVariable UUID databaseId) {
        return liveLoad.recent(monitoring(databaseId));
    }

    @Operation(summary = "대시보드 지표",
            description = "지표 카드, 슬로우 쿼리, 락 대기는 지금 값이고, responseTime·traffic은 1분마다 저장한 카운터로 만든 최근 24시간의 1분 값이다(수집이 안 된 분은 null). spikes는 직전 30분의 중앙값·MAD로 찾은 튄 구간이고 spikeCauses는 규칙으로 만든 추정 원인이다. 다른 계정의 세션까지 보려면 접속 계정에 pg_read_all_stats가 필요하다")
    @ApiResponse(responseCode = "200", description = "조회 성공")
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "503", description = "TARGET_DB_UNAVAILABLE · MASTER_KEY_MISSING", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/dashboard")
    public DashboardOverview overview(@PathVariable UUID databaseId) {
        return dashboard.overview(monitoring(databaseId));
    }

    @Operation(summary = "응답시간 산점도",
            description = "점 하나 = 한 쿼리(queryId+user)의 1분 평균. 1분마다 지표별 상위 10개만 저장하므로 표본에 든 쿼리만 점이 된다. "
                    + "at은 /dashboard 1분 값과 같은 분 끝 시각이라 트래픽과 x축을 공유한다. averageMs는 구간 전체 평균(1.5배 선용)")
    @ApiResponse(responseCode = "200", description = "조회 성공")
    @ApiResponse(responseCode = "400", description = "INVALID_RANGE(range 1m~24h, step 1m만)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/metrics/response-points")
    public ResponsePoints responsePoints(@PathVariable UUID databaseId,
                                         @RequestParam(defaultValue = "1h") String range,
                                         @RequestParam(defaultValue = "1m") String step) {
        return queries.responsePoints(monitoring(databaseId), range, step);
    }

    @Operation(summary = "평균 실행 시간 상위 쿼리",
            description = "구간 동안 쿼리(queryId+user)별 평균·최대(1분 평균 중)·호출 수. pg_stat_statements 1분 표본(지표별 상위 10개) 기준이다. "
                    + "지금 실행 중인 쿼리는 /dashboard의 slowQueries")
    @ApiResponse(responseCode = "200", description = "조회 성공")
    @ApiResponse(responseCode = "400", description = "INVALID_RANGE(range 1m~24h, limit 1~50)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/queries/top")
    public TopQueries topQueries(@PathVariable UUID databaseId,
                                 @RequestParam(defaultValue = "1h") String range,
                                 @RequestParam(defaultValue = "3") int limit) {
        return queries.top(monitoring(databaseId), range, limit);
    }

    @Operation(summary = "쿼리 하나의 전체 문장",
            description = "산점도·상위 쿼리의 queryId로 SQL 입력 화면에 채울 문장을 준다. 목록의 query는 한 줄·80자이고, sqlRef가 없는 쿼리는 "
                    + "maskedSql도 비어 있어 누를 때 이걸 부른다. 서비스 쿼리 목록(#196)에 있으면 JPA식 이름과 잘리지 않은 $n 문장"
                    + "(상수가 든 실제 문장이 있으면 그것과 sqlRef)을, 없으면 pg_stat_statements 문장 전체를 준다. "
                    + "hasParameters면 $n에 값을 넣어야 분석된다")
    @ApiResponse(responseCode = "200", description = "조회 성공")
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND · QUERY_STATEMENT_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/queries/{queryId}/statement")
    public QueryStatementView statement(@PathVariable UUID databaseId,
                                        @PathVariable @io.swagger.v3.oas.annotations.Parameter(description = "산점도·상위 쿼리 응답의 queryId") String queryId) {
        return statements.statement(monitoring(databaseId), queryId);
    }

    @Operation(summary = "그 시각의 활성 세션(#178)",
            description = "튄 구간을 골랐을 때 그 시각에 가장 가까운(±90초) 1분 스냅샷으로 슬로우 쿼리·락 대기 표를 준다. "
                    + "모양은 /dashboard의 slowQueries·lockWaits와 같고, 문장은 가린 값·앞 500자, sql·sqlRef는 null. 보관 7일")
    @ApiResponse(responseCode = "200", description = "조회 성공")
    @ApiResponse(responseCode = "400", description = "INVALID_RANGE (at 형식, 미래 시각)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND · SESSION_SNAPSHOT_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/sessions/snapshot")
    public SessionSnapshotView sessionsAt(@PathVariable UUID databaseId,
                                          @RequestParam @io.swagger.v3.oas.annotations.Parameter(description = "ISO-8601 시각. 예: 2026-12-07T14:03:00+09:00") String at) {
        java.time.Instant instant;
        try {
            instant = java.time.OffsetDateTime.parse(at.strip()).toInstant();
        } catch (java.time.format.DateTimeParseException e) {
            throw new InvalidRangeException("at은 ISO-8601 형식입니다(예: 2026-12-07T14:03:00+09:00).");
        }
        return snapshots.at(monitoring(databaseId), instant);
    }

    /** 서비스 id면 운영 연결로 바꾼다(#183) */
    private UUID monitoring(UUID databaseId) {
        return serviceConnections.forMonitoring(databaseId);
    }
}
