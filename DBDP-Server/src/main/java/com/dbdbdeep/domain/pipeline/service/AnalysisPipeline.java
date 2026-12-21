package com.dbdbdeep.domain.pipeline.service;

import com.dbdbdeep.domain.ai.client.AiCancelledException;
import com.dbdbdeep.domain.ai.client.AiClient;
import com.dbdbdeep.domain.analysis.dto.RewriteCandidates;
import com.dbdbdeep.domain.analysis.service.AnalysisAiJobService;
import com.dbdbdeep.domain.ai.config.AiProperties;
import com.dbdbdeep.domain.ai.dto.AiDiagnoseRequest;
import com.dbdbdeep.domain.ai.dto.AiDiagnosis;
import com.dbdbdeep.domain.ai.dto.AiToolSession;
import com.dbdbdeep.domain.ai.dto.ServiceProfile;
import com.dbdbdeep.domain.analysis.entity.AnalysisAiResult;
import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.repository.AnalysisAiResultRepository;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.connection.service.TargetDataSourceRegistry;
import com.dbdbdeep.domain.history.service.QueryWatcher;
import com.dbdbdeep.domain.incident.service.OpenIncidentGuard;
import com.dbdbdeep.domain.pipeline.entity.AnalysisStage;
import com.dbdbdeep.domain.report.service.ReportService;
import com.dbdbdeep.domain.pipeline.entity.StageStatus;
import com.dbdbdeep.domain.plan.dto.PlanView;
import com.dbdbdeep.domain.plan.entity.AnalysisPlan;
import com.dbdbdeep.domain.plan.entity.PlanKind;
import com.dbdbdeep.domain.plan.repository.AnalysisPlanRepository;
import com.dbdbdeep.domain.plan.service.AnalysisPlanProvider;
import com.dbdbdeep.domain.plan.service.PlanConverter;
import com.dbdbdeep.domain.schema.dto.SchemaSummary;
import com.dbdbdeep.domain.schema.service.SchemaSnapshotService;
import com.dbdbdeep.domain.targetdb.dto.ExplainMode;
import com.dbdbdeep.domain.targetdb.exception.PlanTimeoutException;
import com.dbdbdeep.domain.targetdb.service.TargetDbPlanService;
import com.dbdbdeep.domain.toolsession.config.ToolSessionProperties;
import com.dbdbdeep.domain.toolsession.dto.CheckSpec;
import com.dbdbdeep.domain.toolsession.dto.ToolSessionCreateRequest;
import com.dbdbdeep.domain.toolsession.entity.ToolSessionPurpose;
import com.dbdbdeep.domain.toolsession.service.ToolSessionService;
import com.dbdbdeep.global.exception.BusinessException;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import com.dbdbdeep.global.sql.SqlMasker;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * 분석 1건을 단계 순서대로 실행한다(계획 5.5절).
 * 대상 DB 쿼리가 도는 동안 앱 DB 트랜잭션을 잡지 않고, 저장할 때만 짧은 트랜잭션을 쓴다.
 */
@Component
public class AnalysisPipeline {

    private static final Logger log = LoggerFactory.getLogger(AnalysisPipeline.class);
    static final String GENERIC_FAILURE = "분석 중 오류가 발생했습니다.";

    private final TargetDbPlanService planService;
    private final PlanConverter converter;
    private final AiClient aiClient;
    private final ServiceProfile serviceProfile;
    private final StageRecorder recorder;
    private final AnalysisRequestRepository requestRepository;
    private final AnalysisPlanRepository planRepository;
    private final AnalysisAiResultRepository aiResultRepository;
    private final JsonMapper jsonMapper;
    private final SchemaSnapshotService schemaService;
    private final TargetDataSourceRegistry dataSources;
    private final TransactionTemplate tx;
    private final ToolSessionService toolSessions;
    /** 에이전트에 MCP 도구 세션을 넘길지: http 모드이고 MCP가 introspect할 서비스 키가 있을 때만 */
    private final boolean toolSessionEnabled;
    private final AnalysisAiJobService aiJobs;
    private final ReportService reports;
    private final AnalysisPlanProvider planProvider;
    private final OpenIncidentGuard openIncidents;
    private final QueryWatcher queryWatcher;
    private final SqlDisplayMasking masking;

    /** 의존성 주입 */
    public AnalysisPipeline(TargetDbPlanService planService, PlanConverter converter, AiClient aiClient,
                            ServiceProfile serviceProfile, StageRecorder recorder,
                            AnalysisRequestRepository requestRepository, AnalysisPlanRepository planRepository,
                            AnalysisAiResultRepository aiResultRepository, JsonMapper jsonMapper,
                            SchemaSnapshotService schemaService, TargetDataSourceRegistry dataSources,
                            PlatformTransactionManager transactionManager, ToolSessionService toolSessions,
                            AiProperties aiProperties, ToolSessionProperties toolSessionProperties,
                            AnalysisAiJobService aiJobs, ReportService reports, AnalysisPlanProvider planProvider,
                            OpenIncidentGuard openIncidents, QueryWatcher queryWatcher, SqlDisplayMasking masking) {
        this.queryWatcher = queryWatcher;
        this.masking = masking;
        this.planProvider = planProvider;
        this.openIncidents = openIncidents;
        this.aiJobs = aiJobs;
        this.reports = reports;
        this.planService = planService;
        this.converter = converter;
        this.aiClient = aiClient;
        this.serviceProfile = serviceProfile;
        this.recorder = recorder;
        this.requestRepository = requestRepository;
        this.planRepository = planRepository;
        this.aiResultRepository = aiResultRepository;
        this.jsonMapper = jsonMapper;
        this.schemaService = schemaService;
        this.dataSources = dataSources;
        this.tx = new TransactionTemplate(transactionManager);
        this.toolSessions = toolSessions;
        this.toolSessionEnabled = aiProperties.mode().usesToolSession()
                && !toolSessionProperties.serviceKey().isBlank();
    }

    /**
     * 1~6단계 실행. 실측 시간 초과는 SKIPPED 후 계속, 그 밖의 오류는 해당 단계와 분석을 FAILED로 끝낸다.
     * 사용자가 취소하면 단계 경계(또는 AI 대기 중)에서 멈추고 분석을 CANCELLED로 끝낸다.
     */
    public void run(UUID analysisId, UUID connectionId, String estimatedPlanJson) {
        AnalysisStage current = AnalysisStage.INPUT_RECEIVED;
        try {
            // 1. 접수
            recorder.start(analysisId, current);
            AnalysisRequest submitted = tx.execute(s -> {
                AnalysisRequest request = requestRepository.findById(analysisId).orElseThrow();
                request.start();
                return request;
            });
            String sql = submitted.getSqlText();
            String intent = submitted.getIntent();
            recorder.finish(analysisId, current, StageStatus.DONE, "SQL 안전 검사 통과");

            // 2. 예상 실행계획 (접수 때 받은 결과를 변환·저장)
            current = AnalysisStage.PLAN_ESTIMATED;
            checkCancelled(analysisId);
            recorder.start(analysisId, current);
            PlanView estimated = savePlan(analysisId, PlanKind.ESTIMATED, estimatedPlanJson);
            recorder.finish(analysisId, current, StageStatus.DONE,
                    "예상 비용 %.2f".formatted(estimated.summary().totalCost()));
            // 분석한 쿼리는 상위 10개 밖이어도 1분 실행 추이를 남긴다(#126). 실패해도 분석은 그대로 진행한다
            queryWatcher.watch(connectionId, sql);

            // 3. 실측 실행계획
            current = AnalysisStage.PLAN_MEASURED;
            checkCancelled(analysisId);
            recorder.start(analysisId, current);
            PlanView measured = null;
            // 운영 DB(설정 파일 대상 또는 연결의 환경)면 쿼리를 실행하지 않는다.
            // 같은 서비스에 스테이징 연결이 있으면 그 스테이징에서 잰다(#203)
            TargetDataSourceRegistry.MeasureTarget measureAt = dataSources.measureTarget(connectionId);
            if (measureAt == null) {
                recorder.finish(analysisId, current, StageStatus.SKIPPED,
                        AnalysisPlanProvider.PRODUCTION_SKIP_MESSAGE + " 예상 실행계획으로 진단합니다.");
            } else if (openIncidents.openFor(measureAt.connectionId())) {
                // 같은 대상 서버에 자동 장애가 열려 있으면 실측하지 않는다(#109, #148). 에이전트 도구 세션도 실측을 끈다
                recorder.finish(analysisId, current, StageStatus.SKIPPED,
                        AnalysisPlanProvider.INCIDENT_SKIP_MESSAGE + " 예상 실행계획으로 진단합니다.");
            } else {
                try {
                    String json = planService.explain(dataSources.resolve(measureAt.connectionId()), sql,
                            ExplainMode.MEASURED).planJson();
                    measured = savePlan(analysisId, PlanKind.MEASURED, json);
                    recorder.finish(analysisId, current, StageStatus.DONE,
                            measureAt.prefix() + "실행 시간 %.1fms".formatted(measured.summary().executionTimeMs()));
                } catch (PlanTimeoutException e) {
                    recorder.finish(analysisId, current, StageStatus.SKIPPED,
                            visible(masking.applies(submitted.isSqlMasked()), e.getMessage()) + " 예상 실행계획으로 진단을 계속합니다.");
                }
            }

            // 4. AI 진단
            current = AnalysisStage.DIAGNOSIS;
            checkCancelled(analysisId);
            recorder.start(analysisId, current);
            SchemaSummary schema = schemaSummary(connectionId, estimated);
            AiToolSession toolSession = openToolSession(analysisId, sql);
            AiDiagnosis diagnosis;
            try {
                diagnosis = aiClient.diagnose(
                        new AiDiagnoseRequest(analysisId, sql, estimated, measured, serviceProfile, schema, toolSession,
                                intent, planProvider.load(analysisId).orElse(null)));
            } finally {
                closeToolSession(toolSession);
            }
            String diagnosisJson = jsonMapper.writeValueAsString(diagnosis);
            tx.executeWithoutResult(s -> aiResultRepository.save(AnalysisAiResult.of(analysisId, diagnosisJson, null)));
            recorder.finish(analysisId, current, StageStatus.DONE,
                    // 단계 메시지는 가리는 분석에서 SqlMasker.message를 거치고, 그 규칙은 괄호 안을 값으로 본다(#82).
                    // 백엔드 문구에는 괄호를 쓰지 않는다
                    "판정 %s%s, 근거 %d개%s".formatted(diagnosis.verdict(),
                            diagnosis.conclusion() == null ? "" : " · 결론 " + diagnosis.conclusion(),
                            diagnosis.signals().size(),
                            schema == null ? ", 스키마 정보 없음" : ", 스키마 v" + schema.snapshotVersion()));

            // 5. Required -> Rewrite; otherwise pass the diagnosis through. Preserve the input before rendering.
            current = AnalysisStage.VERIFICATION;
            checkCancelled(analysisId);
            if (reports.available(analysisId)) {
                recorder.start(analysisId, current);
                try {
                    var packet = reports.prepare(analysisId);
                    String rewriteStatus = packet.path("rewrite_status").asString();
                    String candidateNote = measureCandidate(analysisId, connectionId, packet);
                    recorder.finish(analysisId, current,
                            java.util.Set.of("not_required", "failed", "blocked").contains(rewriteStatus)
                                    ? StageStatus.SKIPPED : StageStatus.DONE,
                            "Rewrite: %s.%s 보고서 단계 입력을 저장했습니다.".formatted(rewriteStatus, candidateNote));
                } catch (RuntimeException e) {
                    log.warn("보고서 입력 준비 실패: analysisId={}", analysisId, e);
                    recorder.finish(analysisId, current, StageStatus.SKIPPED, "보고서 입력 준비 실패");
                }
            } else {
                recorder.record(analysisId, current, StageStatus.SKIPPED, "완료된 에이전트 원문이 없어 Rewrite를 건너뜁니다.");
            }
            checkCancelled(analysisId);

            // 6. 보고서: 실패해도 분석은 완료로 둔다(진단 결과는 이미 저장됨, 다시 만들기 API로 재시도)
            current = AnalysisStage.REPORT;
            buildReport(analysisId);

            // 7. 완료: 분석 상태를 먼저 바꾼 뒤 종료 이벤트를 보낸다
            current = AnalysisStage.DONE;
            tx.executeWithoutResult(s -> requestRepository.findById(analysisId).orElseThrow().complete());
            recorder.record(analysisId, current, StageStatus.DONE, "분석 완료");
        } catch (AiCancelledException e) {
            cancelled(analysisId, current, e.getMessage());
        } catch (RuntimeException e) {
            fail(analysisId, current, e);
        } finally {
            aiJobs.clearCancel(analysisId);
        }
    }

    /**
     * 에이전트 결과를 공통 보고서로 만든다. 에이전트 결과가 없으면 SKIPPED, Builder 거절·연결 실패는 FAILED(#152).
     * 보고서 단계의 FAILED는 분석 종료가 아니다(StageEvent.terminal): 분석은 이어서 DONE으로 끝나고 다시 만들기 API로 재시도한다.
     */
    private void buildReport(UUID analysisId) {
        if (!reports.available(analysisId)) {
            recorder.record(analysisId, AnalysisStage.REPORT, StageStatus.SKIPPED,
                    "보고서를 만들 에이전트 결과가 없습니다.");
            return;
        }
        recorder.start(analysisId, AnalysisStage.REPORT);
        try {
            var report = reports.build(analysisId);
            recorder.finish(analysisId, AnalysisStage.REPORT, StageStatus.DONE,
                    "보고서 생성 · 분기 %s".formatted(report.summary().nextRoute()));
        } catch (RuntimeException e) {
            log.warn("보고서 생성 실패: analysisId={}", analysisId, e);
            recorder.finish(analysisId, AnalysisStage.REPORT, StageStatus.FAILED,
                    "보고서 생성 실패: " + visible(masked(analysisId), e.getMessage()));
        }
    }

    /**
     * Rewrite 후보 SQL을 원본과 같은 방식(EXPLAIN ANALYZE)으로 한 번씩 실측해 후보 ID별 CANDIDATE_MEASURED로 저장한다(#150, #160).
     * 원본 실측과 같은 규칙: 운영 연결·자동 장애 중이면 하지 않는다. 결과 비교에서 결과가 다르다고 나온 후보도 하지 않는다.
     * 후보마다 따로 실패(시간 초과·검사 거절·DB 오류)를 처리해 한 후보의 실패가 다른 후보에 번지지 않는다.
     * 후보와 보고서는 그대로 두고 그 후보의 요약값만 비운다. 단계 메시지에 붙일 문구를 돌려준다
     */
    public String measureCandidate(UUID analysisId, UUID connectionId, tools.jackson.databind.JsonNode packet) {
        java.util.List<RewriteCandidates.Entry> candidates = RewriteCandidates.of(packet.path("rewrite_result"));
        if (candidates.isEmpty()) {
            return "";
        }
        boolean several = candidates.size() > 1;
        TargetDataSourceRegistry.MeasureTarget measureAt = dataSources.measureTarget(connectionId);
        if (measureAt == null) {
            return " 운영 DB라 후보를 실측하지 않았습니다.";
        }
        if (openIncidents.openFor(measureAt.connectionId())) {
            return " 장애 중이라 후보를 실측하지 않았습니다.";
        }
        java.util.List<String> notes = new java.util.ArrayList<>();
        for (RewriteCandidates.Entry c : candidates) {
            String label = several ? "후보" + c.id() + " " : "후보 ";
            if (c.resultDiffers()) {
                notes.add(several ? label + "결과가 원본과 달라 실측 안 함" : "결과가 원본과 달라 후보를 실측하지 않았습니다");
                continue;
            }
            try {
                String json = planService.explain(dataSources.resolve(measureAt.connectionId()), c.sql(), ExplainMode.MEASURED)
                        .planJson();
                PlanView measured = savePlan(analysisId, PlanKind.CANDIDATE_MEASURED, c.id(), json);
                notes.add(label + "실측 %.1fms".formatted(measured.summary().executionTimeMs()));
            } catch (RuntimeException e) {
                log.warn("후보 SQL 실측 실패(요약값 없이 진행): analysisId={}, candidateId={}, error={}", analysisId, c.id(),
                        e.getClass().getSimpleName());
                notes.add(label + "실측 실패");
            }
        }
        return " " + measureAt.prefix() + String.join(", ", notes) + ".";
    }

    /** 다음 단계를 시작하기 전에 취소 요청 확인(그 단계가 취소 단계로 기록된다) */
    private void checkCancelled(UUID analysisId) {
        if (aiJobs.cancelRequested(analysisId)) {
            throw new AiCancelledException();
        }
    }

    /** 취소로 끝냄: 분석 CANCELLED, 진행 중 단계 FAILED(종료 이벤트) */
    private void cancelled(UUID analysisId, AnalysisStage stage, String message) {
        log.info("분석 취소: analysisId={}, stage={}", analysisId, stage);
        try {
            tx.executeWithoutResult(s -> requestRepository.findById(analysisId).ifPresent(r -> r.cancel(message)));
            recorder.finish(analysisId, stage, StageStatus.FAILED, message);
        } catch (RuntimeException recordError) {
            log.error("분석 취소 기록 중 오류: analysisId={}", analysisId, recordError);
        }
    }

    /**
     * 진단 동안 에이전트가 쓸 query_check 도구 세션을 발급한다. 세션은 이 분석의 연결(대상 DB)과 SQL에 묶이고,
     * 에이전트는 토큰만 받는다. 발급에 실패해도 진단은 도구 없이 계속한다(실행계획은 요청에 들어 있음).
     */
    private AiToolSession openToolSession(UUID analysisId, String sql) {
        if (!toolSessionEnabled) {
            return null;
        }
        try {
            CheckSpec check = new CheckSpec(sql, null, serviceProfile.slaMs());
            return AiToolSession.from(toolSessions.create(new ToolSessionCreateRequest(
                    ToolSessionPurpose.QUERY_CHECK, check, null, null, null, analysisId)));
        } catch (RuntimeException e) {
            log.warn("도구 세션을 발급하지 못해 도구 없이 진단합니다: analysisId={}", analysisId, e);
            return null;
        }
    }

    /** 진단이 끝나면(성공·실패 모두) 세션을 닫는다. MCP는 다음 introspect에서 대상 DB 연결을 닫는다 */
    private void closeToolSession(AiToolSession toolSession) {
        if (toolSession == null) {
            return;
        }
        try {
            toolSessions.close(toolSession.sessionId());
        } catch (RuntimeException e) {
            log.warn("도구 세션 종료 실패(만료 시각에 끝남): id={}", toolSession.sessionId(), e);
        }
    }

    /** 원본과 변환 요약을 저장하고 변환 결과 반환 */

    /**
     * 예상 실행계획에 나온 테이블만 같은 연결의 최신 스키마 스냅샷에서 골라 AI에 넘긴다.
     * 스냅샷이 없거나 읽기에 실패해도 진단은 계속한다(스키마는 보조 정보).
     */
    private SchemaSummary schemaSummary(UUID connectionId, PlanView estimated) {
        try {
            return schemaService.summaryFor(connectionId, estimated.relationNames()).orElse(null);
        } catch (RuntimeException e) {
            log.warn("스키마 요약을 만들지 못해 없이 진단합니다", e);
            return null;
        }
    }
    private PlanView savePlan(UUID analysisId, PlanKind kind, String planJson) {
        return savePlan(analysisId, kind, "", planJson);
    }

    private PlanView savePlan(UUID analysisId, PlanKind kind, String candidateId, String planJson) {
        PlanView view = converter.convert(planJson);
        String summaryJson = jsonMapper.writeValueAsString(view.summary());
        tx.executeWithoutResult(s -> planRepository.save(AnalysisPlan.of(analysisId, kind, candidateId, planJson, summaryJson)));
        return view;
    }

    /** 단계와 분석을 실패로 기록. 사용자 SQL 전문은 메시지와 로그에 남기지 않는다 */
    private void fail(UUID analysisId, AnalysisStage stage, RuntimeException e) {
        String message = e instanceof BusinessException ? visible(masked(analysisId), e.getMessage()) : GENERIC_FAILURE;
        if (e instanceof BusinessException) {
            log.info("분석 실패: analysisId={}, stage={}, code={}", analysisId, stage, ((BusinessException) e).getCode());
        } else {
            log.error("분석 실패: analysisId={}, stage={}", analysisId, stage, e);
        }
        try {
            tx.executeWithoutResult(s -> requestRepository.findById(analysisId).ifPresent(r -> r.fail(message)));
            recorder.finish(analysisId, stage, StageStatus.FAILED, message);
        } catch (RuntimeException recordError) {
            log.error("분석 실패 기록 중 오류: analysisId={}", analysisId, recordError);
        }
    }

    /** sqlRef로 만든 분석인지(실패 기록 때는 조회 실패도 가리는 쪽으로) */
    private boolean masked(UUID analysisId) {
        try {
            return masking.applies(requestRepository.findById(analysisId).map(AnalysisRequest::isSqlMasked).orElse(true));
        } catch (RuntimeException e) {
            return true;
        }
    }

    /** sqlRef로 만든 분석이면 단계·실패 메시지의 인용 값(PostgreSQL 오류의 "…"·'…')을 가린다(#69). SSE와 상세에 그대로 나간다 */
    private static String visible(boolean masked, String message) {
        return masked ? SqlMasker.message(message) : message;
    }
}
