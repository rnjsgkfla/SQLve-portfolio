package com.dbdbdeep.domain.report.service;

import com.dbdbdeep.domain.analysis.dto.RewriteCandidates;
import com.dbdbdeep.domain.analysis.dto.RewriteView;
import com.dbdbdeep.domain.plan.entity.AnalysisPlan;
import com.dbdbdeep.domain.plan.entity.PlanKind;
import com.dbdbdeep.domain.plan.repository.AnalysisPlanRepository;
import com.dbdbdeep.domain.plan.service.PlanConverter;
import com.dbdbdeep.domain.plan.service.PlanQError;
import com.dbdbdeep.domain.report.dto.ReportCandidate;
import com.dbdbdeep.domain.report.dto.ReportCaseDetail;
import com.dbdbdeep.domain.report.entity.AnalysisReport;
import com.dbdbdeep.domain.rewrite.service.CaseDetailService;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 보고서에 싣는 개선 후보 전체와 원본 실측 요약(#260).
 *
 * <p>후보는 보고서 단계 입력의 Rewrite 결과에서 검증을 통과한 것만, 분석 상세(rewrite.candidates[])와 같은 규칙으로 고른다.
 * 실측 요약·q-error는 분석의 실행계획(analysis_plan)에서 읽는다. 장애 보고서는 실측하지 않으므로 둘 다 null이다.
 * 모두 부가 정보라 읽지 못하면 비우고 보고서 조회를 실패시키지 않는다.
 */
@Slf4j
@Service
public class ReportCandidateService {

    private final ReportFlowService flow;
    private final AnalysisPlanRepository plans;
    private final PlanConverter converter;
    private final CaseDetailService cases;
    private final JsonMapper json;

    public ReportCandidateService(ReportFlowService flow, AnalysisPlanRepository plans, PlanConverter converter,
                                  CaseDetailService cases, JsonMapper json) {
        this.flow = flow;
        this.plans = plans;
        this.converter = converter;
        this.cases = cases;
        this.json = json;
    }

    /** 보고서 응답에 더하는 값 */
    public record Candidates(List<ReportCandidate> candidates, JsonNode baselineSummary, Double baselineMaxQError) {

        public static final Candidates EMPTY = new Candidates(List.of(), null, null);
    }

    /** report: 볼 권한에 맞게 가린 보고서 원문(대표 후보의 영향 분석을 여기서 꺼낸다). masked면 후보 SQL·설명의 상수를 가린다 */
    public Candidates of(AnalysisReport r, JsonNode report, boolean masked) {
        UUID analysisId = r.getAnalysisId();
        Optional<AnalysisPlan> baseline = analysisId == null ? Optional.empty()
                : read(() -> plans.findByAnalysisIdAndKind(analysisId, PlanKind.MEASURED), Optional.empty());
        List<ReportCandidate> list = new ArrayList<>();
        RewriteView view = rewrite(r, masked, analysisId);
        if (view != null) {
            JsonNode impact = report.path("impact");
            for (RewriteView.VerifiedCandidate c : view.candidates()) {
                RewriteView.Candidate p = c.proposal();
                list.add(new ReportCandidate(p.candidateId(), p.caseId(), p.sql(), p.reason(), p.retrievalScore(),
                        c.verification(), c.performance(), p.measuredSummary(),
                        analysisId == null ? null : qError(candidatePlan(analysisId, p.candidateId())),
                        caseDetail(p.caseId(), p.retrievalScore(), masked),
                        RewriteCandidates.PRIMARY.equals(p.candidateId()) && impact.isObject() ? impact : null));
            }
        }
        return new Candidates(List.copyOf(list), baseline.map(AnalysisPlan::getSummaryJson).map(this::tree).orElse(null),
                baseline.map(this::qError).orElse(null));
    }

    /** 목록의 후보 수: 상세 candidates[]의 길이와 같다 */
    public int count(AnalysisReport r) {
        RewriteView view = rewrite(r, false, null);
        return view == null ? 0 : view.candidates().size();
    }

    /** 검증을 통과한 후보 목록이 든 Rewrite 요약. 보고서 단계 입력이 없으면 null. analysisId가 있으면 후보별 실측 요약을 붙인다 */
    private RewriteView rewrite(AnalysisReport r, boolean masked, UUID analysisId) {
        String ownerType = r.getAnalysisId() != null ? "analysis" : r.getIncidentId() != null ? "incident" : null;
        if (ownerType == null) {
            return null;
        }
        UUID owner = r.getAnalysisId() != null ? r.getAnalysisId() : r.getIncidentId();
        return read(() -> RewriteView.from(flow.get(owner, ownerType), masked,
                id -> analysisId == null ? null : candidatePlan(analysisId, id)
                        .map(AnalysisPlan::getSummaryJson).map(this::tree).orElse(null)), null);
    }

    private Optional<AnalysisPlan> candidatePlan(UUID analysisId, String candidateId) {
        return read(() -> plans.findByAnalysisIdAndKindAndCandidateId(analysisId, PlanKind.CANDIDATE_MEASURED, candidateId),
                Optional.empty());
    }

    private Double qError(Optional<AnalysisPlan> plan) {
        return plan.map(this::qError).orElse(null);
    }

    private Double qError(AnalysisPlan plan) {
        return read(() -> PlanQError.max(converter.convert(plan.getPlanJson())), null);
    }

    private ReportCaseDetail caseDetail(String caseId, Double score, boolean masked) {
        if (caseId == null || cases == null) {
            return null;
        }
        return read(() -> cases.find(caseId, score).map(d -> masked ? d.masked() : d).orElse(null), null);
    }

    private JsonNode tree(String text) {
        return text == null ? null : json.readTree(text);
    }

    private static <T> T read(java.util.function.Supplier<T> supplier, T fallback) {
        try {
            return supplier.get();
        } catch (RuntimeException e) {
            log.debug("보고서 후보 부가 정보를 읽지 못해 비움", e);
            return fallback;
        }
    }
}
