package com.dbdbdeep.domain.analysis.service;

import com.dbdbdeep.domain.analysis.dto.AiJobView;
import com.dbdbdeep.domain.analysis.dto.AnalysisDetailResponse;
import com.dbdbdeep.domain.analysis.dto.RewriteCandidates;
import com.dbdbdeep.domain.analysis.dto.RewriteView;
import com.dbdbdeep.domain.analysis.entity.AnalysisAiResult;
import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.exception.AnalysisNotFoundException;
import com.dbdbdeep.domain.analysis.exception.InvalidParameterException;
import com.dbdbdeep.domain.analysis.repository.AnalysisAiJobRepository;
import com.dbdbdeep.domain.analysis.repository.AnalysisAiResultRepository;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.pipeline.dto.StageEvent;
import com.dbdbdeep.domain.pipeline.repository.AnalysisStageLogRepository;
import com.dbdbdeep.domain.plan.dto.PlanView;
import com.dbdbdeep.domain.plan.entity.AnalysisPlan;
import com.dbdbdeep.domain.plan.entity.PlanKind;
import com.dbdbdeep.domain.plan.exception.PlanNotFoundException;
import com.dbdbdeep.domain.plan.repository.AnalysisPlanRepository;
import com.dbdbdeep.domain.plan.service.PlanConverter;
import com.dbdbdeep.domain.plan.service.PlanMasking;
import com.dbdbdeep.domain.report.entity.ReportStageInput;
import com.dbdbdeep.domain.report.repository.ReportStageInputRepository;
import com.dbdbdeep.global.sql.SqlDisplayMasking;
import com.dbdbdeep.global.sql.SqlMasker;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.Locale;
import java.util.UUID;
import java.util.function.UnaryOperator;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** 분석 상세와 실행계획 조회 */
@Slf4j
@Service
@Transactional(readOnly = true)
public class AnalysisQueryService {

    private static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");

    private final AnalysisRequestRepository requestRepository;
    private final AnalysisStageLogRepository stageLogRepository;
    private final AnalysisPlanRepository planRepository;
    private final AnalysisAiResultRepository aiResultRepository;
    private final PlanConverter converter;
    private final JsonMapper jsonMapper;
    private final AnalysisAiJobRepository aiJobRepository;
    private final ReportStageInputRepository reportInputs;
    private final SqlDisplayMasking masking;

    /** 의존성 주입 */
    public AnalysisQueryService(AnalysisRequestRepository requestRepository,
                                AnalysisStageLogRepository stageLogRepository,
                                AnalysisPlanRepository planRepository,
                                AnalysisAiResultRepository aiResultRepository,
                                PlanConverter converter, JsonMapper jsonMapper,
                                AnalysisAiJobRepository aiJobRepository,
                                ReportStageInputRepository reportInputs, SqlDisplayMasking masking) {
        this.masking = masking;
        this.aiJobRepository = aiJobRepository;
        this.reportInputs = reportInputs;
        this.requestRepository = requestRepository;
        this.stageLogRepository = stageLogRepository;
        this.planRepository = planRepository;
        this.aiResultRepository = aiResultRepository;
        this.converter = converter;
        this.jsonMapper = jsonMapper;
    }

    /** 상태, SQL, 단계 목록, 요약값, AI 결과. 내부용: sqlRef로 만든 분석만 가린다 */
    public AnalysisDetailResponse detail(UUID analysisId) {
        AnalysisRequest request = requestRepository.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        return detail(request, masking.applies(request.isSqlMasked()));
    }

    /** 화면용: sqlRef로 만든 분석이거나 분석을 만든 본인이 아니면 SQL·메시지·AI 결과의 상수를 가린다(#69) */
    public AnalysisDetailResponse detail(UUID analysisId, String viewer) {
        AnalysisRequest request = requestRepository.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        return detail(request, masking.applies(request.maskedFor(viewer)));
    }

    private AnalysisDetailResponse detail(AnalysisRequest request, boolean masked) {
        UUID analysisId = request.getId();
        UnaryOperator<JsonNode> view = masked ? SqlMasker::json : UnaryOperator.identity();
        return new AnalysisDetailResponse(
                request.getId(),
                request.getConnectionId(),
                request.getStatus(),
                masked ? SqlMasker.sql(request.getSqlText()) : request.getSqlText(),
                masked,
                request.getIntent(),
                request.getTitle(),
                masked ? SqlMasker.message(request.getErrorMessage()) : request.getErrorMessage(),
                seoul(request.getCreatedAt()),
                seoul(request.getUpdatedAt()),
                stageLogRepository.findByAnalysisIdOrderBySeq(analysisId).stream().map(StageEvent::from)
                        .map(e -> masked ? e.withMessage(SqlMasker.message(e.message())) : e).toList(),
                summary(analysisId, PlanKind.ESTIMATED),
                summary(analysisId, PlanKind.MEASURED),
                aiResultRepository.findById(analysisId).map(AnalysisAiResult::getDiagnosisJson).map(this::json).map(view).orElse(null),
                aiJobRepository.findById(analysisId)
                        .map(j -> new AiJobView(j.getAgent(), j.getExternalId(), j.getStatus(), j.getErrorCode(),
                                j.getResultJson() == null ? null : view.apply(json(j.getResultJson()))))
                        .orElse(null),
                rewrite(analysisId, masked));
    }

    /** Rewrite 결과 요약. 부가 정보라 packet을 읽지 못하면 상세 전체를 실패시키지 않고 null로 둔다 */
    private RewriteView rewrite(UUID analysisId, boolean masked) {
        try {
            return reportInputs.findById(analysisId).filter(i -> "analysis".equals(i.getOwnerType()))
                    .map(ReportStageInput::getPacketJson).map(this::json)
                    .map(packet -> RewriteView.from(packet, masked,
                            (java.util.function.Function<String, JsonNode>) id -> candidateSummary(analysisId, id)))
                    .orElse(null);
        } catch (JacksonException e) {
            log.warn("Rewrite 결과를 읽지 못해 비움: analysisId={}", analysisId, e);
            return null;
        }
    }

    /** 화면용 실행계획(트리 + 요약값). 내부용: sqlRef로 만든 분석만 조건식을 가린다 */
    public PlanView plan(UUID analysisId, String kind) {
        AnalysisRequest request = requestRepository.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        return plan(request, kind, null, masking.applies(request.isSqlMasked()));
    }

    /** 화면용: sqlRef로 만든 분석이거나 분석을 만든 본인이 아니면 조건식의 상수를 가린다(#69) */
    public PlanView plan(UUID analysisId, String kind, String viewer) {
        return plan(analysisId, kind, null, viewer);
    }

    /** candidateId: candidate_measured에서 볼 후보(#160). 없으면 대표 후보 "1". 다른 종류에는 줄 수 없다 */
    public PlanView plan(UUID analysisId, String kind, String candidateId, String viewer) {
        AnalysisRequest request = requestRepository.findById(analysisId).orElseThrow(AnalysisNotFoundException::new);
        return plan(request, kind, candidateId, masking.applies(request.maskedFor(viewer)));
    }

    /** 저장된 원본을 다시 변환해 변환 규칙 변경이 바로 반영된다. 없는 후보·실측하지 않은 후보는 404(다른 후보로 대신하지 않음) */
    private PlanView plan(AnalysisRequest request, String kind, String candidateId, boolean masked) {
        PlanKind planKind = parseKind(kind);
        if (planKind != PlanKind.CANDIDATE_MEASURED && candidateId != null && !candidateId.isBlank()) {
            throw new InvalidParameterException("candidateId는 kind=candidate_measured에서만 쓸 수 있습니다.");
        }
        String id = planKind == PlanKind.CANDIDATE_MEASURED ? RewriteCandidates.normalize(candidateId) : "";
        AnalysisPlan plan = planRepository.findByAnalysisIdAndKindAndCandidateId(request.getId(), planKind, id)
                .orElseThrow(PlanNotFoundException::new);
        PlanView view = converter.convert(plan.getPlanJson());
        // 노드 → SQL 위치(#117). 화면에 보이는 문장(가렸으면 가린 문장) 기준이다.
        // 원본 계획은 분석 상세의 sql, 후보 계획은 그 후보의 SQL(rewrite.candidates[].proposal.sql) 기준(#180).
        // 후보 SQL을 찾지 못하면 위치를 붙이지 않는다(sqlSpans null)
        String sql = planKind == PlanKind.CANDIDATE_MEASURED ? candidateSql(request.getId(), id) : request.getSqlText();
        if (sql != null) {
            view = com.dbdbdeep.domain.targetdb.service.SqlSpans.attach(view, masked ? SqlMasker.sql(sql) : sql);
        }
        return masked ? PlanMasking.mask(view) : view;
    }

    /** 저장된 Rewrite 결과에서 후보 SQL(원문). 없거나 읽지 못하면 null */
    private String candidateSql(UUID analysisId, String candidateId) {
        try {
            return reportInputs.findById(analysisId).filter(i -> "analysis".equals(i.getOwnerType()))
                    .map(ReportStageInput::getPacketJson).map(this::json)
                    .flatMap(packet -> RewriteCandidates.find(packet.path("rewrite_result"), candidateId))
                    .map(RewriteCandidates.Entry::sql)
                    .orElse(null);
        } catch (JacksonException e) {
            log.warn("후보 SQL을 읽지 못해 위치를 비움: analysisId={}, candidateId={}", analysisId, candidateId, e);
            return null;
        }
    }

    /** estimated | measured (대소문자 무시) */
    private PlanKind parseKind(String kind) {
        try {
            return PlanKind.valueOf(kind.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException | NullPointerException e) {
            throw new InvalidParameterException("kind는 estimated, measured, candidate_measured만 가능합니다.");
        }
    }

    /** 후보 ID의 실측 요약값 JSON(#160). 없으면 null */
    private JsonNode candidateSummary(UUID analysisId, String candidateId) {
        return planRepository.findByAnalysisIdAndKindAndCandidateId(analysisId, PlanKind.CANDIDATE_MEASURED, candidateId)
                .map(AnalysisPlan::getSummaryJson)
                .map(this::json)
                .orElse(null);
    }

    /** 저장된 요약값 JSON */
    private JsonNode summary(UUID analysisId, PlanKind kind) {
        return planRepository.findByAnalysisIdAndKind(analysisId, kind)
                .map(AnalysisPlan::getSummaryJson)
                .map(this::json)
                .orElse(null);
    }

    /** JSON 문자열 → 트리(null이면 null) */
    private JsonNode json(String text) {
        return text == null ? null : jsonMapper.readTree(text);
    }

    /** API 시간대(서울)로 변환 */
    private static OffsetDateTime seoul(Instant instant) {
        return instant == null ? null : OffsetDateTime.ofInstant(instant, SEOUL);
    }
}
