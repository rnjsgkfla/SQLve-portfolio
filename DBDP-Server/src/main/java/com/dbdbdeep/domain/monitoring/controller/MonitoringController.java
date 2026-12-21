package com.dbdbdeep.domain.monitoring.controller;

import com.dbdbdeep.domain.monitoring.dto.ResourcesResponse;
import com.dbdbdeep.domain.monitoring.service.MonitoringService;
import com.dbdbdeep.global.dto.ErrorResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 대상 DB 자원 지표. 백엔드가 Prometheus를 대신 조회한다 */
@Tag(name = "Monitoring", description = "대상 DB CPU·메모리·접속 수 (기본 대상 DB)")
@RestController
public class MonitoringController {

    private final MonitoringService monitoring;

    public MonitoringController(MonitoringService monitoring) {
        this.monitoring = monitoring;
    }

    @Operation(summary = "최근 자원 시계열",
            description = "series: cpu(cores), memory(bytes, PSS), connections(count). 수집이 안 된 구간은 점이 없다(0으로 채우지 않음)")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "조회 성공"),
            @ApiResponse(responseCode = "400", description = "INVALID_MONITORING_RANGE · INVALID_PARAMETER", content = @Content(schema = @Schema(implementation = ErrorResponse.class))),
            @ApiResponse(responseCode = "404", description = "CONNECTION_NOT_FOUND · MONITORING_NOT_COLLECTED: 자원을 수집하는 DB가 아닌 연결", content = @Content(schema = @Schema(implementation = ErrorResponse.class))),
            @ApiResponse(responseCode = "503", description = "MONITORING_UNAVAILABLE: Prometheus 미설정·응답 없음", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))})
    @GetMapping("/api/monitoring/resources")
    public ResourcesResponse resources(
            @Parameter(description = "조회 구간(최대 1d)") @RequestParam(defaultValue = "1h") String range,
            @Parameter(description = "점 간격. 비우면 자동") @RequestParam(required = false) String step,
            @Parameter(description = "등록한 연결. 비우면 기본 대상 DB. Prometheus가 수집하는 서버(기본 대상 DB)의 연결이 아니면 404") @RequestParam(required = false) UUID connectionId) {
        return monitoring.recent(range, step, connectionId);
    }

    @Operation(summary = "분석 실행 구간의 자원 시계열", description = "분석 생성 1분 전부터 종료 1분 뒤(진행 중이면 지금)까지")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "조회 성공"),
            @ApiResponse(responseCode = "404", description = "ANALYSIS_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class))),
            @ApiResponse(responseCode = "503", description = "MONITORING_UNAVAILABLE", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))})
    @GetMapping("/api/analyses/{analysisId}/resources")
    public ResourcesResponse analysisResources(@PathVariable UUID analysisId) {
        return monitoring.forAnalysis(analysisId);
    }
}
