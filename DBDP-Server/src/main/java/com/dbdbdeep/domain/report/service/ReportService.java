package com.dbdbdeep.domain.report.service;

import com.dbdbdeep.domain.analysis.entity.AnalysisAiJob;
import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.exception.AnalysisNotFoundException;
import com.dbdbdeep.domain.analysis.repository.AnalysisAiJobRepository;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.report.client.ReportBuilderClient;
import com.dbdbdeep.domain.plan.service.AnalysisPlanProvider;
import com.dbdbdeep.domain.report.dto.ReportBuildRequest;
import com.dbdbdeep.domain.report.dto.ReportCaseDetail;
import com.dbdbdeep.domain.report.dto.ReportPage;
import com.dbdbdeep.domain.report.dto.ReportQueryView;
import com.dbdbdeep.domain.report.dto.ReportResponse;
import com.dbdbdeep.domain.report.dto.ReportSummary;
import com.dbdbdeep.domain.report.entity.AnalysisReport;
import com.dbdbdeep.domain.report.exception.ReportNotAvailableException;
import com.dbdbdeep.domain.report.exception.ReportNotFoundException;
import com.dbdbdeep.domain.report.exception.ReportReviewException;
import com.dbdbdeep.domain.report.repository.AnalysisReportRepository;
import com.dbdbdeep.domain.rewrite.service.CaseDetailService;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import com.dbdbdeep.global.sql.SqlMasker;
import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 분석의 에이전트 결과를 공통 Report Builder로 보내 보고서를 만들고 보관한다.
 * Builder는 같은 입력에 같은 보고서를 주므로, 같은 작업(source)의 보고서가 이미 있으면 다시 만들지 않는다.
 */
@Slf4j
@Service
public class ReportService {

    /** 보고서로 바꿀 수 있는 작업 상태. failed도 dba_report가 있으면 미확인 상태를 보존해 보고한다 */
    private static final Set<String> FINISHED = Set.of("done", "failed");
    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    static final int VERSION = 1;

    private final ReportBuilderClient builder;
    private final AnalysisReportRepository reports;
    private final AnalysisRequestRepository analyses;
    private final AnalysisAiJobRepository aiJobs;
    private final JsonMapper jsonMapper;
    private final Clock clock;
    private final ReportFlowService flow;
    private final AnalysisPlanProvider planProvider;
    private final CaseDetailService cases;
    private final SqlDisplayMasking masking;
    /** 보고서 속 쿼리 이름·원문(#163). 단위 테스트에서는 없다 */
    private ReportQueryService queries;

    @Autowired(required = false)
    void setQueries(ReportQueryService queries) {
        this.queries = queries;
    }

    /** 보고서에 싣는 개선 후보 전체(#260). 단위 테스트에서는 없다 */
    private ReportCandidateService candidates;

    @Autowired(required = false)
    void setCandidates(ReportCandidateService candidates) {
        this.candidates = candidates;
    }

    @Autowired
    public ReportService(ReportBuilderClient builder, AnalysisReportRepository reports,
                         AnalysisRequestRepository analyses, AnalysisAiJobRepository aiJobs, JsonMapper jsonMapper,
                         ReportFlowService flow, AnalysisPlanProvider planProvider, CaseDetailService cases,
                         SqlDisplayMasking masking) {
        this(builder, reports, analyses, aiJobs, jsonMapper, Clock.systemUTC(), flow, planProvider, cases, masking);
    }

    ReportService(ReportBuilderClient builder, AnalysisReportRepository reports, AnalysisRequestRepository analyses,
                  AnalysisAiJobRepository aiJobs, JsonMapper jsonMapper, Clock clock, ReportFlowService flow,
                  AnalysisPlanProvider planProvider) {
        this(builder, reports, analyses, aiJobs, jsonMapper, clock, flow, planProvider, null);
    }

    /** 단위 테스트용: 화면 가리기를 켠 상태(#69 규칙) */
    ReportService(ReportBuilderClient builder, AnalysisReportRepository reports, AnalysisRequestRepository analyses,
                  AnalysisAiJobRepository aiJobs, JsonMapper jsonMapper, Clock clock, ReportFlowService flow,
                  AnalysisPlanProvider planProvider, CaseDetailService cases) {
        this(builder, reports, analyses, aiJobs, jsonMapper, clock, flow, planProvider, cases, new SqlDisplayMasking(true));
    }

    ReportService(ReportBuilderClient builder, AnalysisReportRepository reports, AnalysisRequestRepository analyses,
                  AnalysisAiJobRepository aiJobs, JsonMapper jsonMapper, Clock clock, ReportFlowService flow,
                  AnalysisPlanProvider planProvider, CaseDetailService cases, SqlDisplayMasking masking) {
        this.masking = masking;
        this.planProvider = planProvider;
        this.cases = cases;
        this.builder = builder;
        this.reports = reports;
        this.analyses = analyses;
        this.aiJobs = aiJobs;
        this.jsonMapper = jsonMapper;
        this.clock = clock;
        this.flow = flow;
    }

    /** 보고서 단계 입력을 준비할 수 있는지. Builder 미설정이어도 완료된 진단은 전달한다. */
    public boolean available(UUID analysisId) {
        return aiJobs.findById(analysisId)
                .filter(j -> FINISHED.contains(j.getStatus()) && j.getResultJson() != null)
                .isPresent();
    }

    /** Run the branch before rendering; the next REPORT step reuses this exact, durable packet. */
    public JsonNode prepare(UUID analysisId) {
        AnalysisRequest analysis = analyses.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        AnalysisAiJob job = aiJobs.findById(analysisId)
                .filter(j -> FINISHED.contains(j.getStatus()) && j.getResultJson() != null)
                .orElseThrow(() -> new ReportNotAvailableException("완료된 에이전트 작업이 없습니다."));
        var entry = new ReportBuildRequest.Entry(job.getAgent(), job.getTargetId(), environment(job.getEnvironment()),
                analysis.getIntent(), null);
        var request = new ReportBuildRequest(UUID.randomUUID().toString(), VERSION,
                OffsetDateTime.now(clock.withZone(SEOUL)).truncatedTo(ChronoUnit.SECONDS).toString(),
                job.getAgent(), job.getExternalId(), entry, jsonMapper.readTree(job.getResultJson()), plans(analysisId));
        flow.prepare(analysisId, "analysis", request);
        return flow.get(analysisId, "analysis");
    }

    /** 보고서를 만들거나, 같은 작업의 보고서가 이미 있으면 그것을 돌려준다 */
    public ReportResponse build(UUID analysisId) {
        return buildAnalysis(analysisId, false);
    }

    private ReportResponse buildAnalysis(UUID analysisId, boolean retryRewrite) {
        AnalysisRequest analysis = analyses.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        AnalysisAiJob job = aiJobs.findById(analysisId)
                .orElseThrow(() -> new ReportNotAvailableException("이 분석에는 AI 에이전트 작업이 없습니다."));
        if (!FINISHED.contains(job.getStatus()) || job.getResultJson() == null) {
            throw new ReportNotAvailableException("에이전트 작업이 끝나지 않았습니다(" + job.getStatus() + ").");
        }
        return buildFrom(analysisId, null, job.getAgent(), job.getExternalId(),
                new ReportBuildRequest.Entry(job.getAgent(), job.getTargetId(), environment(job.getEnvironment()),
                        analysis.getIntent(), null),
                job.getResultJson(), retryRewrite);
    }

    /**
     * 운영 진단(Monitoring Agent)의 보고서. source_type=monitoring, entry.type=incident, entry.alert=보낸 경보.
     * 진단이 done이 아니면 만들지 않는다(Builder가 미완료 결과를 422로 거절).
     */
    public ReportResponse buildForIncident(UUID incidentId, String agentId, String agentStatus, String targetId,
                                           String environment, JsonNode alert, String resultJson, boolean retryRewrite) {
        if (!"done".equals(agentStatus) || resultJson == null) {
            throw new ReportNotAvailableException("운영 진단이 끝나지 않았습니다(" + agentStatus + ").");
        }
        return buildFrom(null, incidentId, "monitoring", agentId,
                new ReportBuildRequest.Entry("incident", targetId, environment(environment), null, alert),
                resultJson, retryRewrite);
    }

    /** 분석의 저장된 실행계획(#120). 없으면 null */
    private JsonNode plans(UUID analysisId) {
        return planProvider.load(analysisId).<JsonNode>map(jsonMapper::valueToTree).orElse(null);
    }

    public boolean enabled() {
        return builder.enabled();
    }

    /** 같은 source의 보고서가 있으면 그것, 없으면 Builder로 만들어 저장 */
    private ReportResponse buildFrom(UUID analysisId, UUID incidentId, String sourceType, String sourceId,
                                     ReportBuildRequest.Entry entry, String payloadJson, boolean retryRewrite) {
        UUID ownerId = analysisId != null ? analysisId : incidentId;
        return flow.withOwnerLock(ownerId, () -> buildPrepared(analysisId, incidentId, ownerId, sourceType, sourceId,
                entry, payloadJson, retryRewrite));
    }

    private ReportResponse buildPrepared(UUID analysisId, UUID incidentId, UUID ownerId, String sourceType,
                                         String sourceId, ReportBuildRequest.Entry entry, String payloadJson,
                                         boolean retryRewrite) {
        var fallback = reports.findBySourceTypeAndSourceIdAndReportVersion(sourceType, sourceId, VERSION);
        if (fallback.isPresent() && !flow.hasInput(ownerId)) {
            return toResponse(fallback.get()); // A report created before the flow existed.
        }
        if (retryRewrite && fallback.isPresent() && fallback.get().decided()) {
            // 재작성 재시도(몇 분)를 돌리기 전에 막는다. 결정한 뒤 본문(후보 SQL)이 바뀌면 DBA가 본 적 없는 후보에 결정이 붙는다
            throw ReportReviewException.alreadyDecided();
        }
        UUID reportId = fallback.map(AnalysisReport::getReportId).orElseGet(UUID::randomUUID);
        OffsetDateTime createdAt = fallback.map(r -> r.getCreatedAt().atZone(SEOUL).toOffsetDateTime())
                .orElseGet(() -> OffsetDateTime.now(clock.withZone(SEOUL)).truncatedTo(ChronoUnit.SECONDS));
        ReportBuildRequest request = new ReportBuildRequest(reportId.toString(), VERSION, createdAt.toString(),
                sourceType, sourceId, entry, jsonMapper.readTree(payloadJson),
                analysisId == null ? null : plans(analysisId));
        String ownerType = analysisId != null ? "analysis" : "incident";
        ReportBuildRequest prepared = retryRewrite ? flow.prepare(ownerId, ownerType, request, true)
                : flow.prepare(ownerId, ownerType, request);
        var existing = sourceType.equals(prepared.sourceType()) && sourceId.equals(prepared.sourceId())
                ? fallback : reports.findBySourceTypeAndSourceIdAndReportVersion(prepared.sourceType(), prepared.sourceId(), VERSION);
        if (existing.isPresent()) {
            flow.rendered(ownerId, prepared, true);
            return toResponse(existing.get());
        }
        if (fallback.isPresent() && fallback.get().decided()) {
            // 결정한 보고서의 본문을 바꾸게 되는 경우는 Builder를 부르기 전에 막는다(재작성 재시도가 아니어도, #143 리뷰).
            // 같은 source면 위에서 기존 보고서를 그대로 돌려준다
            flow.rendered(ownerId, prepared, false);
            throw ReportReviewException.alreadyDecided();
        }
        if (!builder.enabled()) {
            throw new ReportNotAvailableException("보고서 서버는 미설정이지만 보고서 입력은 report-input에 보존했습니다.");
        }
        JsonNode report;
        try {
            report = builder.build(prepared);
        } catch (RuntimeException e) {
            flow.rendered(ownerId, prepared, false);
            throw e;
        }

        if (fallback.isPresent() && fallback.get().getReportId().toString().equals(prepared.reportId())) {
            // 같은 id를 다른 source로 다시 만든다. 기존 행을 고쳐 검토 상태(받은 함·DBA 결정)를 지킨다
            AnalysisReport saved = replaceContent(ownerId, fallback.get().getReportId(), prepared,
                    jsonMapper.writeValueAsString(report), approvalHash(report),
                    report.path("rewrite").path("candidate").isObject());
            log.info("보고서 다시 만듦: analysisId={}, incidentId={}, reportId={}, source={}", analysisId, incidentId,
                    reportId, prepared.sourceId());
            pinQueries(saved, report);
            flow.rendered(ownerId, prepared, true);
            return toResponse(saved);
        }
        AnalysisReport saved = AnalysisReport.of(UUID.fromString(prepared.reportId()), analysisId, incidentId, VERSION,
                prepared.sourceType(), prepared.sourceId(), jsonMapper.writeValueAsString(report), approvalHash(report),
                OffsetDateTime.parse(prepared.createdAt()).toInstant());
        try {
            reports.saveAndFlush(saved);
        } catch (DataIntegrityViolationException e) {
            // 동시에 다시 만들기가 들어온 경우: 먼저 저장된 것을 쓴다
            return reports.findBySourceTypeAndSourceIdAndReportVersion(prepared.sourceType(), prepared.sourceId(), VERSION)
                    .map(this::toResponse).orElseThrow(() -> e);
        }
        log.info("보고서 생성: analysisId={}, incidentId={}, reportId={}, source={}", analysisId, incidentId,
                reportId, sourceId);
        pinQueries(saved, report);
        flow.rendered(ownerId, prepared, true);
        return toResponse(saved);
    }

    /**
     * 기존 행의 본문만 바꿔 저장한다. 재작성 재시도는 몇 분 걸릴 수 있어서, 처음 읽은 행 대신 저장 직전에 다시 읽는다.
     * 그 짧은 사이에 행이 바뀌었으면(낙관적 잠금 오류) 한 번 더 읽어 고친다. 그 사이 DBA가 결정했으면 409(#143 리뷰)
     * 시도마다 findById·saveAndFlush가 각자 트랜잭션으로 돈다. 바깥에 @Transactional을 붙이면 첫 실패로 rollback-only가 되어
     * 다시 시도해도 커밋할 수 없으니, 이 경로에는 트랜잭션을 걸지 않는다
     */
    private AnalysisReport replaceContent(UUID ownerId, UUID reportId, ReportBuildRequest prepared, String reportJson,
                                          String hash, boolean hasCandidate) {
        for (int attempt = 1; ; attempt++) {
            AnalysisReport current = reports.findById(reportId).orElseThrow(ReportNotFoundException::new);
            if (current.decided()) {
                // 재작성 재시도 중에 DBA가 결정했다
                flow.rendered(ownerId, prepared, false);
                throw ReportReviewException.alreadyDecided();
            }
            current.replaceContent(prepared.sourceType(), prepared.sourceId(), reportJson, hash, hasCandidate,
                    clock.instant());
            try {
                reports.saveAndFlush(current);
                return current;
            } catch (ObjectOptimisticLockingFailureException e) {
                if (attempt >= 2) {
                    throw e;
                }
            }
        }
    }

    /** Rendering is optional: the packet contains diagnosis, Rewrite status/result and exact Builder request. */
    public JsonNode inputForAnalysis(UUID analysisId, String viewer) {
        var analysis = analyses.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        JsonNode packet = flow.get(analysisId, "analysis");
        return masking.applies(analysis.maskedFor(viewer)) ? SqlMasker.json(packet) : packet;
    }

    public JsonNode inputForIncident(UUID incidentId) {
        return masking.json(flow.get(incidentId, "incident"));
    }

    /** 운영 진단의 최신 보고서 */
    public java.util.Optional<ReportResponse> forIncident(UUID incidentId) {
        return reports.findFirstByIncidentIdOrderByReportVersionDesc(incidentId).map(this::toResponse);
    }

    public ReportResponse get(UUID reportId) {
        return reports.findById(reportId).map(this::toResponse).orElseThrow(ReportNotFoundException::new);
    }

    /** 화면용(#69): 본인 분석이 아니면 가린다 */
    public ReportResponse get(UUID reportId, String viewer) {
        return reports.findById(reportId).map(r -> toResponse(r, viewer)).orElseThrow(ReportNotFoundException::new);
    }

    public ReportResponse forAnalysis(UUID analysisId) {
        if (!analyses.existsById(analysisId)) {
            throw new AnalysisNotFoundException();
        }
        return reports.findFirstByAnalysisIdOrderByReportVersionDesc(analysisId).map(this::toResponse)
                .orElseThrow(ReportNotFoundException::new);
    }

    /** 화면용(#69): 본인 분석이 아니면 가린다 */
    public ReportResponse forAnalysis(UUID analysisId, String viewer) {
        if (!analyses.existsById(analysisId)) {
            throw new AnalysisNotFoundException();
        }
        return reports.findFirstByAnalysisIdOrderByReportVersionDesc(analysisId).map(r -> toResponse(r, viewer))
                .orElseThrow(ReportNotFoundException::new);
    }

    /** 화면용 다시 만들기(#69): 응답은 본인 분석이 아니면 가린다 */
    public ReportResponse build(UUID analysisId, String viewer) {
        ReportResponse built = buildAnalysis(analysisId, true);
        return reports.findById(built.summary().reportId()).map(r -> toResponse(r, viewer)).orElse(built);
    }

    public ReportPage list(int page, int size) {
        Page<AnalysisReport> p = reports.findAllByOrderByCreatedAtDesc(PageRequest.of(page, size));
        return new ReportPage(p.map(r -> ReportSummary.of(r, nextRoute(read(r)))).getContent(), page, size,
                p.getTotalElements());
    }

    /** 내부용: sqlRef로 만든 분석의 보고서만 가린다 */
    private ReportResponse toResponse(AnalysisReport r) {
        return toResponse(r, a -> a.isSqlMasked());
    }

    /** 화면용: sqlRef로 만든 분석이거나 분석을 만든 본인이 아니면 원본·후보 SQL과 근거의 상수를 가린다(#69). 저장된 원문은 그대로 */
    private ReportResponse toResponse(AnalysisReport r, String viewer) {
        return toResponse(r, a -> a.maskedFor(viewer));
    }

    private ReportResponse toResponse(AnalysisReport r, java.util.function.Predicate<AnalysisRequest> maskRule) {
        JsonNode report = read(r);
        Optional<AnalysisRequest> analysis = r.getAnalysisId() == null ? Optional.empty() : analyses.findById(r.getAnalysisId());
        boolean masked = masking.applies(r.getIncidentId() != null || r.getAnalysisId() != null
                && analysis.map(maskRule::test).orElse(true));
        JsonNode shown = masked ? SqlMasker.json(report) : report;
        ReportCandidateService.Candidates c = candidatesFor(r, shown, masked);
        return new ReportResponse(ReportSummary.of(r, nextRoute(report), analysis.map(AnalysisRequest::getTitle).orElse(null)), shown,
                caseDetail(report, masked), queries(r, report, masked), c.candidates(), c.baselineSummary(),
                c.baselineMaxQError());
    }

    /** 후보가 참고한 사례의 상세(#124). 유사도는 보고서의 사례 판정(assessments)에서 가져온다 */
    public ReportCaseDetail caseDetail(JsonNode report, boolean masked) {
        JsonNode rewrite = report.path("rewrite");
        JsonNode caseId = rewrite.path("candidate").path("case_id");
        if (cases == null || !caseId.isString()) {
            return null;
        }
        Double score = null;
        for (JsonNode assessment : rewrite.path("assessments")) {
            if (caseId.equals(assessment.path("case_id")) && assessment.path("retrieval_score").isNumber()) {
                score = assessment.path("retrieval_score").doubleValue();
            }
        }
        Optional<ReportCaseDetail> found;
        try {
            found = cases.find(caseId.stringValue(), score);
        } catch (RuntimeException e) {
            // 부가 정보라 보고서 생성·조회를 실패시키지 않는다(CaseDetailService도 오류를 내지 않지만 한 번 더 막는다)
            log.warn("사례 상세를 붙이지 못함: caseId={}", caseId.stringValue(), e);
            return null;
        }
        return found.map(d -> masked ? d.masked() : d).orElse(null);
    }

    /** 보고서 화면(#91)용: 이 사람에게 SQL 상수를 가려야 하는지(운영 진단 보고서는 항상 가림) */
    public boolean maskedFor(AnalysisReport r, String viewer) {
        return masking.applies(r.getIncidentId() != null || r.getAnalysisId() != null
                && analyses.findById(r.getAnalysisId()).map(a -> a.maskedFor(viewer)).orElse(true));
    }

    /** 보고서 화면(#91)용: 쿼리별 이름·설명·원문(#163) */
    public List<ReportQueryView> queriesFor(AnalysisReport r, String viewer) {
        return queries(r, read(r), maskedFor(r, viewer));
    }

    /** 보고서 화면용 개선 후보 전체와 원본 실측 요약(#260). shown은 볼 권한에 맞게 가린 보고서 원문 */
    public ReportCandidateService.Candidates candidatesFor(AnalysisReport r, JsonNode shown, boolean masked) {
        return candidates == null ? ReportCandidateService.Candidates.EMPTY : candidates.of(r, shown, masked);
    }

    /** 목록의 후보 수(#260) */
    public int candidateCount(AnalysisReport r) {
        return candidates == null ? 0 : candidates.count(r);
    }

    /** 영향받는 쿼리 원문을 수집본이 지워지기 전에 고정한다(#217) */
    private void pinQueries(AnalysisReport r, JsonNode report) {
        if (queries != null) {
            queries.pin(r, report);
        }
    }

    private List<ReportQueryView> queries(AnalysisReport r, JsonNode report, boolean masked) {
        return queries == null ? List.of() : queries.views(r, report, masked);
    }

    /** 이 보고서의 Rewrite 결과 원문(가리지 않음, #160). 보고서 단계 입력이 없거나 Rewrite를 부르지 않았으면 MissingNode */
    public JsonNode rewriteResult(AnalysisReport r) {
        try {
            JsonNode packet = r.getAnalysisId() != null ? flow.get(r.getAnalysisId(), "analysis")
                    : r.getIncidentId() != null ? flow.get(r.getIncidentId(), "incident") : null;
            return packet == null ? tools.jackson.databind.node.MissingNode.getInstance() : packet.path("rewrite_result");
        } catch (RuntimeException e) {
            return tools.jackson.databind.node.MissingNode.getInstance();
        }
    }

    /** 가리지 않은 원문. 승인 대상 SQL 기록처럼 저장용으로만 쓴다(화면에 내리지 않음) */
    public JsonNode rawReport(AnalysisReport r) {
        return read(r);
    }

    /** 보고서 화면(#91)용: 볼 권한에 맞게 가린 원문 */
    public JsonNode reportFor(AnalysisReport r, String viewer) {
        JsonNode report = read(r);
        return maskedFor(r, viewer) ? SqlMasker.json(report) : report;
    }

    private JsonNode read(AnalysisReport r) {
        return jsonMapper.readTree(r.getReportJson());
    }

    private static String nextRoute(JsonNode report) {
        JsonNode v = report.path("next_route");
        return v.isString() ? v.asString() : null;
    }

    private static String approvalHash(JsonNode report) {
        JsonNode v = report.path("approval_target").path("target_hash");
        return v.isString() ? v.asString() : null;
    }

    /** Builder가 받는 값: production / staging / unknown */
    private static String environment(String value) {
        if (value == null) {
            return "unknown";
        }
        String v = value.toLowerCase();
        return v.equals("production") || v.equals("staging") ? v : "unknown";
    }
}
