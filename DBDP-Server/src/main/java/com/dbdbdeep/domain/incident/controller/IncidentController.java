package com.dbdbdeep.domain.incident.controller;

import com.dbdbdeep.domain.incident.dto.IncidentCreateRequest;
import com.dbdbdeep.domain.incident.dto.IncidentCreatedResponse;
import com.dbdbdeep.domain.incident.dto.IncidentPage;
import com.dbdbdeep.domain.incident.dto.IncidentResponse;
import com.dbdbdeep.domain.incident.service.IncidentService;
import com.dbdbdeep.domain.report.dto.ReportResponse;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.security.Principal;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** 운영 진단: 증상을 Monitoring Agent에 맡겨 원인을 찾는다(기본 대상 DB) */
@Tag(name = "Incident", description = "운영 진단 (Monitoring Agent)")
@Validated
@RestController
@RequestMapping("/api/incidents")
public class IncidentController {

    private final IncidentService incidents;

    public IncidentController(IncidentService incidents) {
        this.incidents = incidents;
    }

    @Operation(summary = "운영 진단 요청", description = "보통 1분, 길면 몇 분. 상세 조회로 상태를 확인한다")
    @ApiResponses({
            @ApiResponse(responseCode = "202", description = "접수"),
            @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER"),
            @ApiResponse(responseCode = "409", description = "INCIDENT_TARGET_BUSY: 같은 대상 DB 진단 중"),
            @ApiResponse(responseCode = "503", description = "MONITORING_AGENT_UNAVAILABLE")})
    @PostMapping
    @ResponseStatus(HttpStatus.ACCEPTED)
    public IncidentCreatedResponse create(@Valid @RequestBody IncidentCreateRequest request, Principal principal) {
        return incidents.create(request, principal.getName());
    }

    @Operation(summary = "운영 진단 목록", description = "최근 순")
    @GetMapping
    public IncidentPage list(@RequestParam(defaultValue = "0") @Min(0) int page,
                             @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size) {
        return incidents.list(page, size);
    }

    @Operation(summary = "운영 진단 상세", description = "진행 중이면 progress, 끝나면 diagnosis(보고서 원문)·route·reportId")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "조회 성공"),
            @ApiResponse(responseCode = "404", description = "INCIDENT_NOT_FOUND")})
    @GetMapping("/{incidentId}")
    public IncidentResponse get(@PathVariable UUID incidentId) {
        return incidents.get(incidentId);
    }

    @Operation(summary = "운영 진단 취소", description = "에이전트에 취소를 보낸다. 진행 중인 모델 호출이 끝난 뒤 멈춘다")
    @ApiResponses({
            @ApiResponse(responseCode = "202", description = "취소 요청됨"),
            @ApiResponse(responseCode = "404", description = "INCIDENT_NOT_FOUND"),
            @ApiResponse(responseCode = "409", description = "INCIDENT_NOT_CANCELLABLE")})
    @PostMapping("/{incidentId}/cancel")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public Map<String, Object> cancel(@PathVariable UUID incidentId) {
        incidents.requestCancel(incidentId);
        return Map.of("incidentId", incidentId, "status", "CANCELLING");
    }

    @Operation(summary = "운영 진단의 공통 보고서")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "조회 성공"),
            @ApiResponse(responseCode = "404", description = "INCIDENT_NOT_FOUND · REPORT_NOT_FOUND")})
    @GetMapping("/{incidentId}/report")
    public ReportResponse report(@PathVariable UUID incidentId) {
        return incidents.report(incidentId);
    }

    @Operation(summary = "운영 진단 보고서 다시 만들기", description = "이미 있으면 그것을 돌려준다")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "생성 또는 기존 보고서"),
            @ApiResponse(responseCode = "409", description = "REPORT_NOT_AVAILABLE · REPORT_ALREADY_DECIDED(DBA가 이미 결정한 보고서)"),
            @ApiResponse(responseCode = "502", description = "REPORT_BUILD_FAILED")})
    @PostMapping("/{incidentId}/report")
    public ReportResponse rebuildReport(@PathVariable UUID incidentId) {
        return incidents.rebuildReport(incidentId);
    }
}
