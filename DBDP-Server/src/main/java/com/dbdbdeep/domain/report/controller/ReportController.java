package com.dbdbdeep.domain.report.controller;

import com.dbdbdeep.domain.analysis.exception.InvalidParameterException;
import com.dbdbdeep.domain.report.dto.ReportDecisionRequest;
import com.dbdbdeep.domain.report.dto.ReportDetailResponse;
import com.dbdbdeep.domain.report.dto.ReportExportRequest;
import com.dbdbdeep.domain.report.dto.ReportExportResponse;
import com.dbdbdeep.domain.report.dto.ReportListResponse;
import com.dbdbdeep.domain.report.dto.ReportRequestBody;
import com.dbdbdeep.domain.report.entity.ReportStatus;
import com.dbdbdeep.domain.report.service.ReportReviewService;
import io.swagger.v3.oas.annotations.Parameter;
import com.dbdbdeep.domain.report.dto.ReportResponse;
import com.dbdbdeep.domain.report.service.ReportService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.util.UUID;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 공통 보고서 조회 */
@Tag(name = "Report", description = "AI 에이전트 결과로 만든 공통 보고서(Report Builder v1.1)")
@Validated
@RestController
public class ReportController {

    private final ReportService reports;
    private final ReportReviewService review;

    public ReportController(ReportService reports, ReportReviewService review) {
        this.review = review;
        this.reports = reports;
    }

    @Operation(summary = "분석의 보고서", description = "분석 파이프라인의 REPORT 단계가 만든 보고서")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "조회 성공"),
            @ApiResponse(responseCode = "404", description = "ANALYSIS_NOT_FOUND · REPORT_NOT_FOUND(아직 없음)")})
    @GetMapping("/api/analyses/{analysisId}/report")
    public ReportResponse forAnalysis(@PathVariable UUID analysisId, java.security.Principal principal) {
        return reports.forAnalysis(analysisId, viewer(principal));
    }

    @Operation(summary = "보고서 단계 입력", description = "진단·Rewrite 결과와 Builder 요청. 보고서 서버 장애 시에도 조회 가능")
    @GetMapping("/api/analyses/{analysisId}/report-input")
    public tools.jackson.databind.JsonNode input(@PathVariable UUID analysisId, java.security.Principal principal) {
        return reports.inputForAnalysis(analysisId, viewer(principal));
    }

    @Operation(summary = "운영 진단의 보고서 단계 입력", description = "진단·Rewrite 결과와 Builder 요청")
    @GetMapping("/api/incidents/{incidentId}/report-input")
    public tools.jackson.databind.JsonNode incidentInput(@PathVariable UUID incidentId) {
        return reports.inputForIncident(incidentId);
    }

    @Operation(summary = "분석의 보고서 다시 만들기",
            description = "보고서 서버 장애로 REPORT 단계가 건너뛰어졌을 때 같은 에이전트 결과로 다시 만든다. 이미 있으면 그것을 돌려준다")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "생성 또는 기존 보고서"),
            @ApiResponse(responseCode = "404", description = "ANALYSIS_NOT_FOUND"),
            @ApiResponse(responseCode = "409", description = "REPORT_NOT_AVAILABLE: 에이전트 작업 없음·미완료, 보고서 서버 미설정. "
                    + "REPORT_ALREADY_DECIDED: DBA가 이미 결정한 보고서"),
            @ApiResponse(responseCode = "502", description = "REPORT_BUILD_FAILED: 보고서 서버 거절·응답 없음")})
    @PostMapping("/api/analyses/{analysisId}/report")
    public ReportResponse rebuild(@PathVariable UUID analysisId, java.security.Principal principal) {
        return reports.build(analysisId, viewer(principal));
    }

    @Operation(summary = "보고서 목록(R4)",
            description = "보고서로 내보낸 것만 나온다. scope=mine: 내가 내보낸 보고서(요청 전 포함), inbox: 남이 요청한 보고서(요청 전과 내가 내보낸 것 제외, DBA만). "
                    + "본인이 내보낸 보고서는 다른 DBA가 결정하므로 결재함에 넣지 않는다. 그 보고서는 scope=mine에서 본다. "
                    + "counts는 같은 scope·q·updatedSince 안에서 상태 필터를 빼고 센 상태별 건수. size=0이면 counts만. "
                    + "updatedSince를 줘도 요청 전·결정 대기 보고서는 항상 포함")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "조회 성공"),
            @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER (scope·status·sort·updatedSince 형식)"),
            @ApiResponse(responseCode = "403", description = "FORBIDDEN: DBA가 아닌데 scope=inbox")})
    @GetMapping("/api/reports")
    public ReportListResponse list(
            @Parameter(description = "mine(기본) · inbox") @RequestParam(defaultValue = "mine") String scope,
            @Parameter(description = "상태 코드, 쉼표로 여러 개. 비우면 전체") @RequestParam(required = false) String status,
            @Parameter(description = "제목·보고서 번호·요청자 이름 검색") @RequestParam(required = false) String q,
            @Parameter(description = "ISO-8601. 이 시각 이후 바뀐 보고서") @RequestParam(required = false) String updatedSince,
            @Parameter(description = "requestedAt,desc · updatedAt,desc. 비우면 inbox는 요청 순, mine은 변경 순")
            @RequestParam(required = false) String sort,
            @RequestParam(defaultValue = "0") @Min(0) int page,
            @RequestParam(defaultValue = "20") @Min(0) @Max(100) int size,
            java.security.Principal principal) {
        if (!"mine".equals(scope) && !"inbox".equals(scope)) {
            throw new InvalidParameterException("scope는 mine 또는 inbox입니다.");
        }
        if (sort != null && !sort.isBlank() && !sort.equals("requestedAt,desc") && !sort.equals("updatedAt,desc")) {
            throw new InvalidParameterException("sort는 requestedAt,desc 또는 updatedAt,desc입니다.");
        }
        java.util.Set<ReportStatus> statuses = java.util.EnumSet.noneOf(ReportStatus.class);
        if (status != null && !status.isBlank()) {
            for (String s : status.split(",")) {
                try {
                    statuses.add(ReportStatus.valueOf(s.strip()));
                } catch (IllegalArgumentException e) {
                    throw new InvalidParameterException("알 수 없는 상태입니다: " + s.strip());
                }
            }
        }
        java.time.Instant since = null;
        if (updatedSince != null && !updatedSince.isBlank()) {
            try {
                since = java.time.OffsetDateTime.parse(updatedSince.strip()).toInstant();
            } catch (java.time.format.DateTimeParseException e) {
                throw new InvalidParameterException("updatedSince는 ISO-8601 형식입니다(예: 2026-11-01T00:00:00+09:00).");
            }
        }
        return review.list(viewer(principal),
                new ReportReviewService.ListQuery(scope, statuses, q, since, sort, page, size));
    }

    @Operation(summary = "보고서 상세(R6·R7)",
            description = "meta(제목·상태·요청자·대상 DB), report(Builder 원문), decisions(요청·결정 이력). "
                    + "개발자는 자기가 내보낸 보고서, DBA는 요청된 보고서와 자기 보고서를 연다. 내보내기 전 보고서는 분석한 본인과 DBA만")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "조회 성공"),
            @ApiResponse(responseCode = "404", description = "REPORT_NOT_FOUND (없거나 볼 권한 없음)")})
    @GetMapping("/api/reports/{reportId}")
    public ReportDetailResponse get(@PathVariable UUID reportId, java.security.Principal principal) {
        return review.detail(reportId, viewer(principal));
    }

    @Operation(summary = "보고서로 내보내기",
            description = "REPORT 단계가 만든 보고서에 제목을 붙여 '내 보고서'(요청 전, DRAFT)로 올린다. 처음이면 201, 이미 내보냈으면 기존 보고서 200")
    @ApiResponses({
            @ApiResponse(responseCode = "201", description = "내보냄"),
            @ApiResponse(responseCode = "200", description = "이미 내보낸 보고서"),
            @ApiResponse(responseCode = "403", description = "FORBIDDEN: 본인 분석이 아님"),
            @ApiResponse(responseCode = "404", description = "ANALYSIS_NOT_FOUND"),
            @ApiResponse(responseCode = "409", description = "REPORT_NOT_READY: 보고서 생성 중이거나 보고서 서버 장애(다시 만들기는 POST /api/analyses/{id}/report)")})
    @PostMapping("/api/analyses/{analysisId}/report/export")
    public org.springframework.http.ResponseEntity<ReportExportResponse> export(
            @PathVariable UUID analysisId,
            @jakarta.validation.Valid @org.springframework.web.bind.annotation.RequestBody(required = false) ReportExportRequest body,
            java.security.Principal principal) {
        ReportReviewService.Exported result = review.export(analysisId, body == null ? null : body.title(), viewer(principal));
        return org.springframework.http.ResponseEntity
                .status(result.created() ? org.springframework.http.HttpStatus.CREATED : org.springframework.http.HttpStatus.OK)
                .body(result.body());
    }

    @Operation(summary = "DBA에게 요청",
            description = "DRAFT → 검증된 후보가 있으면 PENDING(승인 대기), 없으면 TUNING_REQUESTED(튜닝 대기). "
                    + "candidateId로 승인 대상 후보를 고른다(#160, 없으면 대표 후보. 대표 후보가 검증되지 않았으면 검증된 첫 후보, #260). 고른 후보는 상세의 selectedCandidate. 바뀐 상세를 돌려준다")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "요청됨"),
            @ApiResponse(responseCode = "400", description = "VALIDATION_FAILED: 이 보고서의 후보가 아닌 candidateId"),
            @ApiResponse(responseCode = "403", description = "FORBIDDEN: 내보낸 본인이 아님"),
            @ApiResponse(responseCode = "409", description = "REPORT_ALREADY_REQUESTED · REPORT_NOT_VERIFIED(미검증 후보 명시 선택)")})
    @PostMapping("/api/reports/{reportId}/request")
    public ReportDetailResponse request(
            @PathVariable UUID reportId,
            @jakarta.validation.Valid @org.springframework.web.bind.annotation.RequestBody(required = false) ReportRequestBody body,
            java.security.Principal principal) {
        return review.request(reportId, body == null ? null : body.memo(), body == null ? null : body.candidateId(),
                viewer(principal));
    }

    @Operation(summary = "요청 취소", description = "결정 전(PENDING·TUNING_REQUESTED) → DRAFT. 바뀐 상세를 돌려준다")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "취소됨"),
            @ApiResponse(responseCode = "403", description = "FORBIDDEN: 내보낸 본인이 아님"),
            @ApiResponse(responseCode = "409", description = "REPORT_NOT_WAITING")})
    @PostMapping("/api/reports/{reportId}/request/cancel")
    public ReportDetailResponse cancel(@PathVariable UUID reportId, java.security.Principal principal) {
        return review.cancel(reportId, viewer(principal));
    }

    @Operation(summary = "DBA 결정",
            description = "후보 있음: HOLD·REJECT·APPROVE, 후보 없음: HOLD·NO_ACTION·START_TUNING. HOLD·REJECT·NO_ACTION은 코멘트 필수. "
                    + "reportVersion·targetHash가 지금 보고서와 다르면 REPORT_STALE. 승인은 기록일 뿐 운영 DB에 적용하지 않는다. "
                    + "APPROVE에 candidateId를 주면 그 후보를 승인 대상으로 바꾼다(#260, 상세 candidates[] 중 하나. 없으면 요청 때 고른 후보). "
                    + "DBA 여러 명이면 먼저 저장한 결정만 성공. 바뀐 상세를 돌려준다")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "결정됨"),
            @ApiResponse(responseCode = "400", description = "VALIDATION_FAILED: 고를 수 없는 결정, 필수 코멘트 없음, 이 보고서의 후보가 아닌 candidateId"),
            @ApiResponse(responseCode = "403", description = "FORBIDDEN: DBA가 아님"),
            @ApiResponse(responseCode = "409", description = "REPORT_NOT_WAITING · REPORT_STALE · REPORT_NOT_VERIFIED(검증되지 않은 후보 승인)")})
    @PostMapping("/api/reports/{reportId}/decision")
    public ReportDetailResponse decide(
            @PathVariable UUID reportId,
            @jakarta.validation.Valid @org.springframework.web.bind.annotation.RequestBody ReportDecisionRequest body,
            java.security.Principal principal) {
        return review.decide(reportId, body, viewer(principal));
    }

    /** 로그인한 사번. sqlRef로 만든 분석이거나 본인 분석이 아니면 보고서의 SQL 상수를 가린다(#69) */
    private static String viewer(java.security.Principal principal) {
        return principal == null ? null : principal.getName();
    }
}
