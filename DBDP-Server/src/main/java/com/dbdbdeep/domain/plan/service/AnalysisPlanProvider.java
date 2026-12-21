package com.dbdbdeep.domain.plan.service;

import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.repository.AnalysisRequestRepository;
import com.dbdbdeep.domain.pipeline.entity.AnalysisStage;
import com.dbdbdeep.domain.pipeline.entity.StageStatus;
import com.dbdbdeep.domain.pipeline.repository.AnalysisStageLogRepository;
import com.dbdbdeep.domain.plan.dto.AnalysisPlans;
import com.dbdbdeep.domain.plan.dto.PlanNode;
import com.dbdbdeep.domain.plan.dto.PlanView;
import com.dbdbdeep.domain.plan.entity.AnalysisPlan;
import com.dbdbdeep.domain.plan.entity.PlanKind;
import com.dbdbdeep.domain.plan.repository.AnalysisPlanRepository;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 분석의 저장된 실행계획을 진단 에이전트·보고서에 넘길 모양으로 꺼낸다(#120).
 * 진단과 보고서가 모두 이것만 써서 같은 분석이면 같은 계획을 본다.
 * 상수는 가리지 않는다: 받는 쪽(에이전트·Builder)은 SQL 원문도 받고, 사람에게 보이는 조회 응답은 기존 마스킹을 거친다.
 */
@Service
public class AnalysisPlanProvider {

    /** 실측 단계를 운영 DB라서 건너뛸 때의 메시지 앞부분(AnalysisPipeline과 같은 문구) */
    public static final String PRODUCTION_SKIP_MESSAGE = "운영 DB는 실측하지 않습니다.";
    /** 자동 감지 장애가 진행 중이라 건너뛸 때의 메시지 앞부분(#109) */
    public static final String INCIDENT_SKIP_MESSAGE = "장애가 진행 중이라 실측하지 않습니다.";

    private final AnalysisRequestRepository analyses;
    private final AnalysisPlanRepository plans;
    private final AnalysisStageLogRepository stages;
    private final PlanConverter converter;
    private final int maxNodes;

    public AnalysisPlanProvider(AnalysisRequestRepository analyses, AnalysisPlanRepository plans,
                                AnalysisStageLogRepository stages, PlanConverter converter,
                                @Value("${plan.export.max-nodes:500}") int maxNodes) {
        this.analyses = analyses;
        this.plans = plans;
        this.stages = stages;
        this.converter = converter;
        this.maxNodes = maxNodes;
    }

    /** 분석이 없거나 예상 계획이 저장되지 않았으면 빈 값 */
    @Transactional(readOnly = true)
    public Optional<AnalysisPlans> load(UUID analysisId) {
        Optional<AnalysisRequest> analysis = analyses.findById(analysisId);
        Optional<AnalysisPlan> estimated = plans.findByAnalysisIdAndKind(analysisId, PlanKind.ESTIMATED);
        if (analysis.isEmpty() || estimated.isEmpty()) {
            return Optional.empty();
        }
        Optional<AnalysisPlan> measured = plans.findByAnalysisIdAndKind(analysisId, PlanKind.MEASURED);
        return Optional.of(new AnalysisPlans(analysisId, analysis.get().getSqlHash(),
                plan(estimated.get()), measured.map(this::plan).orElse(null),
                measured.isPresent() ? null : skippedReason(analysisId)));
    }

    private AnalysisPlans.Plan plan(AnalysisPlan saved) {
        PlanView view = converter.convert(saved.getPlanJson());
        int[] budget = {maxNodes};
        PlanNode root = limit(view.root(), budget);
        return new AnalysisPlans.Plan(saved.getId(), saved.getKind().name(), root, view.summary(), budget[0] < 0);
    }

    /** 실측 단계 기록으로 판단한다. 운영 DB 문구면 production, 장애 중이면 incident, 그 밖에 건너뛰었으면 timeout */
    private String skippedReason(UUID analysisId) {
        return stages.findByAnalysisIdAndStage(analysisId, AnalysisStage.PLAN_MEASURED)
                .filter(s -> s.getStatus() == StageStatus.SKIPPED)
                .map(s -> reason(s.getMessage()))
                .orElse("not_measured");
    }

    static String reason(String message) {
        if (message == null) {
            return "timeout";
        }
        if (message.startsWith(PRODUCTION_SKIP_MESSAGE)) {
            return "production";
        }
        return message.startsWith(INCIDENT_SKIP_MESSAGE) ? "incident" : "timeout";
    }

    /**
     * 위에서부터(깊이 우선) 노드를 budget개까지 남긴다. 넘으면 budget이 음수가 되고 나머지 자식은 뺀다.
     * 루트는 항상 남긴다.
     */
    static PlanNode limit(PlanNode node, int[] budget) {
        if (node == null) {
            return null;
        }
        budget[0]--;
        if (node.children() == null || node.children().isEmpty()) {
            return node;
        }
        List<PlanNode> kept = new ArrayList<>();
        boolean changed = false;
        for (PlanNode child : node.children()) {
            if (budget[0] <= 0) {
                budget[0] = -1;
                changed = true;
                break;
            }
            PlanNode limited = limit(child, budget);
            changed |= limited != child;
            kept.add(limited);
        }
        return changed ? node.toBuilder().children(kept).build() : node;
    }
}
