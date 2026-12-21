package com.dbdbdeep.domain.analysis.controller;

import com.dbdbdeep.domain.analysis.dto.AnalysisCancelResponse;
import com.dbdbdeep.domain.analysis.dto.AnalysisCreateRequest;
import com.dbdbdeep.domain.analysis.dto.AnalysisCreatedResponse;
import com.dbdbdeep.domain.analysis.dto.AnalysisDetailResponse;
import com.dbdbdeep.domain.analysis.entity.AnalysisStatus;
import com.dbdbdeep.domain.analysis.exception.MaskedSubmitException;
import com.dbdbdeep.domain.analysis.exception.SqlRefNotFoundException;
import com.dbdbdeep.domain.analysis.service.AnalysisAiJobService;
import com.dbdbdeep.domain.analysis.service.AnalysisQueryService;
import com.dbdbdeep.domain.analysis.service.AnalysisService;
import com.dbdbdeep.domain.analysis.service.SqlRefStore;
import com.dbdbdeep.domain.dbservice.service.ServiceConnectionResolver;
import com.dbdbdeep.domain.plan.dto.PlanView;
import com.dbdbdeep.domain.pipeline.dto.StageEvent;
import com.dbdbdeep.global.dto.ErrorResponse;
import com.dbdbdeep.global.exception.BusinessException;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** SQL 분석 접수, 진행 상황(SSE), 결과 조회 */
@Tag(name = "Analysis", description = "SQL 분석")
@RestController
@RequestMapping("/api/analyses")
public class AnalysisController {

    private final AnalysisService analysisService;
    private final AnalysisQueryService queryService;
    private final AnalysisAiJobService aiJobs;
    private final SqlRefStore sqlRefs;
    private final SqlDisplayMasking masking;
    private final ServiceConnectionResolver serviceConnections;

    /** 의존성 주입 */
    public AnalysisController(AnalysisService analysisService, AnalysisQueryService queryService,
                              AnalysisAiJobService aiJobs, SqlRefStore sqlRefs, SqlDisplayMasking masking,
                              ServiceConnectionResolver serviceConnections) {
        this.masking = masking;
        this.serviceConnections = serviceConnections;
        this.analysisService = analysisService;
        this.queryService = queryService;
        this.aiJobs = aiJobs;
        this.sqlRefs = sqlRefs;
    }

    /** 분석 접수 */
    @Operation(summary = "분석 접수",
            description = "안전 검사와 예상 실행계획(EXPLAIN)을 바로 확인하고, 통과하면 202와 분석 ID를 돌려준다. "
                    + "sql 대신 sqlRef(대시보드·ERD의 참조)를 보내면 서버가 원문을 찾아 분석하고, 그 분석의 상세·실행계획·보고서는 SQL 상수를 가린다(화면 가리기를 켰을 때만, SQL_MASKING_ENABLED 기본 꺼짐 #135). "
                    + "오류: 400 VALIDATION_FAILED(sql·sqlRef 둘 다 없거나 둘 다 있음) · SQL_*(안전 검사, 예: SQL_NOT_SELECT) · SQL_EXECUTION_FAILED(detail에 위치·hint), "
                    + "404 SQL_REF_NOT_FOUND, 429 TOO_MANY_ANALYSES")
    @ApiResponse(responseCode = "400", description = "VALIDATION_FAILED · SQL_*(안전 검사) · SQL_EXECUTION_FAILED(detail에 SqlErrorDetail)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "SQL_REF_NOT_FOUND(sqlRef가 없거나 30분이 지났거나 다른 서비스의 것)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "429", description = "TOO_MANY_ANALYSES", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @PostMapping
    @ResponseStatus(HttpStatus.ACCEPTED)
    public AnalysisCreatedResponse create(@Valid @RequestBody AnalysisCreateRequest request, java.security.Principal principal) {
        String requestedBy = principal == null ? null : principal.getName();
        if (request.byRef()) {
            // 대시보드·ERD에서 가져온 쿼리: 원문은 서버에서 찾고, 이 분석의 응답은 상수를 가린다(#69).
            // 가릴지는 저장해 두고 화면 가리기 설정은 읽을 때 적용한다(#135). 그래야 나중에 설정을 켜도 다시 가려진다
            // 참조는 발급한 연결에 묶여 있다: 대시보드(s_)는 운영 연결, 분석(a_)은 스테이징 연결. 화면은 서비스 id를 보내므로
            // 연결 id끼리가 아니라 같은 서비스인지로 대조한다. 다른 서비스의 참조는 그대로 404(#246)
            SqlRefStore.Resolved ref = sqlRefs.resolve(request.sqlRef().strip(), null);
            if (request.connectionId() != null && !serviceConnections.sameService(request.connectionId(), ref.connectionId())) {
                throw new SqlRefNotFoundException();
            }
            // 분석·실측은 서비스의 스테이징 연결에서 돈다(#183). 참조의 연결(운영일 수 있음)을 그대로 넘기지 않고
            // 서비스 id로 넘겨 submit 안의 forAnalysis가 스테이징을 고르게 한다
            UUID target = serviceConnections.serviceOf(
                    request.connectionId() != null ? request.connectionId() : ref.connectionId());
            try {
                return new AnalysisCreatedResponse(analysisService.submit(ref.sql(), target, request.intent(),
                        request.title(), requestedBy, ref.masked()), AnalysisStatus.PENDING);
            } catch (BusinessException e) {
                // 안전 검사·EXPLAIN 오류 문구에 값이 들어갈 수 있어 가린다(화면 가리기를 켰을 때만, #135)
                throw masking.enabled() ? new MaskedSubmitException(e) : e;
            }
        }
        return new AnalysisCreatedResponse(analysisService.submit(request.sql(), request.connectionId(), request.intent(), request.title(), requestedBy, false),
                AnalysisStatus.PENDING);
    }

    /** 진행 상황 SSE */
    @Operation(summary = "진행 상황 구독(SSE)",
            description = "이벤트 이름 stage, data는 StageEvent. 지난 단계를 먼저 보내고, 끝나면(DONE 또는 FAILED) 연결을 닫는다. "
                    + "이벤트는 항상 seq 순서로 온다. 이벤트 id는 seq-status이며, 재연결 시 Last-Event-ID 헤더를 보내면 그 뒤 이벤트만 보낸다. "
                    + "15초마다 heartbeat 주석을 보낸다.")
    @ApiResponse(responseCode = "200", description = "stage 이벤트 스트림. 이벤트 하나의 data 형식",
            content = @Content(mediaType = MediaType.TEXT_EVENT_STREAM_VALUE, schema = @Schema(implementation = StageEvent.class)))
    @ApiResponse(responseCode = "404", description = "ANALYSIS_NOT_FOUND (JSON으로 응답)",
            content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE, schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping(value = "/{analysisId}/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter events(@PathVariable UUID analysisId,
                             @Parameter(description = "재연결 시 마지막으로 받은 이벤트 id(브라우저 EventSource가 자동으로 보냄)")
                             @RequestHeader(value = "Last-Event-ID", required = false) String lastEventId,
                             java.security.Principal principal) {
        return analysisService.subscribe(analysisId, lastEventId, principal == null ? null : principal.getName());
    }

    /** 분석 취소 */
    @Operation(summary = "분석 취소",
            description = "진행 중(PENDING·RUNNING)인 분석을 취소한다. 다음 단계 경계나 AI 결과 대기 중에 멈추며, "
                    + "AI 에이전트 작업이 있으면 에이전트에도 취소를 보낸다. 멈추면 SSE로 FAILED 이벤트가 오고 상태는 CANCELLED")
    @ApiResponse(responseCode = "202", description = "취소 요청 접수(status=CANCELLING)")
    @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER (잘못된 id)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "ANALYSIS_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "409", description = "ANALYSIS_NOT_CANCELLABLE (이미 끝남)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @PostMapping("/{analysisId}/cancel")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public AnalysisCancelResponse cancel(@PathVariable UUID analysisId) {
        aiJobs.requestCancel(analysisId);
        return new AnalysisCancelResponse(analysisId, "CANCELLING");
    }

    /** 분석 상세 */
    @Operation(summary = "분석 상세", description = "상태, SQL, 단계 목록, 실행계획 요약값, AI 진단 결과. "
            + "sqlRef로 만든 분석이거나 분석을 만든 본인이 아니면 SQL·메시지·AI 결과의 상수를 가리고 sqlMasked: true(화면 가리기를 켰을 때만, SQL_MASKING_ENABLED 기본 꺼짐 #135). 꺼져 있으면 늘 원문이고 sqlMasked: false")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER (잘못된 id)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "ANALYSIS_NOT_FOUND", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/{analysisId}")
    public AnalysisDetailResponse detail(@PathVariable UUID analysisId, java.security.Principal principal) {
        return queryService.detail(analysisId, principal == null ? null : principal.getName());
    }

    /** 화면용 실행계획 */
    @Operation(summary = "실행계획 트리", description = "노드 트리와 요약값(PlanView). 실측이 없으면 404 PLAN_NOT_FOUND. "
            + "candidate_measured는 candidateId로 후보를 고른다(#160, 없으면 대표 후보). "
            + "sqlRef로 만든 분석이거나 분석을 만든 본인이 아니면 조건식의 상수를 가린다(화면 가리기를 켰을 때만, SQL_MASKING_ENABLED 기본 꺼짐 #135)")
    @ApiResponse(responseCode = "200", description = "성공")
    @ApiResponse(responseCode = "400", description = "INVALID_PARAMETER (잘못된 id·kind)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "404", description = "ANALYSIS_NOT_FOUND · PLAN_NOT_FOUND(실측을 건너뜀·후보 실측 없음)", content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @GetMapping("/{analysisId}/plan")
    public PlanView plan(@PathVariable UUID analysisId,
                         @Parameter(description = "estimated | measured | candidate_measured(Rewrite 후보 실측, #150)") @RequestParam(defaultValue = "measured") String kind,
                         @Parameter(description = "candidate_measured에서 볼 후보 ID(#160, rewrite.candidates[].proposal.candidateId). "
                                 + "없으면 대표 후보 \"1\". 없는 후보·실측하지 않은 후보는 404 PLAN_NOT_FOUND")
                         @RequestParam(required = false) String candidateId,
                         java.security.Principal principal) {
        return queryService.plan(analysisId, kind, candidateId, principal == null ? null : principal.getName());
    }
}
