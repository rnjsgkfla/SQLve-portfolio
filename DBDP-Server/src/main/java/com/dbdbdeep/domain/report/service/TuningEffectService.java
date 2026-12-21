package com.dbdbdeep.domain.report.service;

import com.dbdbdeep.domain.analysis.dto.RewriteCandidates;
import com.dbdbdeep.domain.analysis.exception.InvalidParameterException;
import com.dbdbdeep.domain.plan.entity.AnalysisPlan;
import com.dbdbdeep.domain.plan.entity.PlanKind;
import com.dbdbdeep.domain.plan.repository.AnalysisPlanRepository;
import com.dbdbdeep.domain.report.dto.TuningEffectResponse;
import com.dbdbdeep.domain.report.entity.AnalysisReport;
import com.dbdbdeep.domain.report.entity.DecisionChoice;
import com.dbdbdeep.domain.report.entity.ReportDecision;
import com.dbdbdeep.domain.report.entity.ReportStatus;
import com.dbdbdeep.domain.report.repository.AnalysisReportRepository;
import com.dbdbdeep.domain.report.repository.ReportDecisionRepository;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * 튜닝 효과 누적(#177). DBA가 승인한 분석 보고서마다 원본과 승인 대상 후보의 1회 실행 시간을 비교한다.
 * 백엔드 실측(EXPLAIN ANALYZE)을 먼저 쓰고, 없으면 Rewrite 에이전트의 성능 비교 값을 쓴다.
 * 운영에 실제 적용했는지는 백엔드가 모르므로 "승인 = 효과 예정"으로 센다.
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class TuningEffectService {

    static final ZoneId SEOUL = ZoneId.of("Asia/Seoul");
    static final int DEFAULT_DAYS = 30;
    static final int MAX_DAYS = 366;

    private final ReportDecisionRepository decisions;
    private final AnalysisReportRepository reports;
    private final AnalysisPlanRepository plans;
    private final ReportService reportService;
    private final JsonMapper jsonMapper;

    public TuningEffectResponse effects(LocalDate from, LocalDate to) {
        LocalDate end = to != null ? to : LocalDate.now(SEOUL);
        LocalDate start = from != null ? from : end.minusDays(DEFAULT_DAYS - 1);
        if (start.isAfter(end)) {
            throw new InvalidParameterException("from은 to보다 늦을 수 없습니다.");
        }
        if (ChronoUnit.DAYS.between(start, end) + 1 > MAX_DAYS) {
            throw new InvalidParameterException("기간은 최대 " + MAX_DAYS + "일입니다.");
        }
        Instant lower = start.atStartOfDay(SEOUL).toInstant();
        Instant upper = end.plusDays(1).atStartOfDay(SEOUL).toInstant();

        // 같은 보고서에 승인이 두 번 남을 일은 없지만, 있으면 마지막 승인 시각
        Map<UUID, Instant> approvedAt = new HashMap<>();
        for (ReportDecision d : decisions.findByChoiceAndDecidedAtGreaterThanEqualAndDecidedAtLessThan(
                DecisionChoice.APPROVE, lower, upper)) {
            approvedAt.merge(d.getReportId(), d.getDecidedAt(), (a, b) -> a.isAfter(b) ? a : b);
        }

        List<Effect> effects = new ArrayList<>();
        for (AnalysisReport r : reports.findAllById(approvedAt.keySet())) {
            if (r.getStatus() != ReportStatus.APPROVED || r.getAnalysisId() == null
                    || r.getSelectedCandidateId() == null) {
                continue;
            }
            effects.add(effect(r, approvedAt.get(r.getReportId())));
        }
        effects.sort(Comparator.comparing(Effect::approvedAt).reversed());
        return new TuningEffectResponse(start, end, summary(effects), days(effects, start, end),
                effects.stream().map(Effect::item).toList());
    }

    private Effect effect(AnalysisReport r, Instant approvedAt) {
        String candidateId = r.getSelectedCandidateId();
        Double original = executionMs(r.getAnalysisId(), PlanKind.MEASURED, "");
        Double candidate = executionMs(r.getAnalysisId(), PlanKind.CANDIDATE_MEASURED, candidateId);
        String source = "backend";
        if (original == null || candidate == null) {
            double[] agent = agentMs(r, candidateId);
            original = agent == null ? null : agent[0];
            candidate = agent == null ? null : agent[1];
            source = agent == null ? null : "agent";
        }
        Double saved = null;
        Double pct = null;
        if (original != null && candidate != null) {
            saved = round(original - candidate);
            pct = original > 0 ? round((original - candidate) / original * 100) : null;
        }
        return new Effect(approvedAt, saved, pct, new TuningEffectResponse.Item(r.getReportId().toString(),
                r.getDisplayNo(), r.getTitle(), approvedAt.toString(), candidateId, original, candidate, saved, pct,
                source));
    }

    /** 백엔드가 저장한 실행계획 요약의 실행 시간 */
    private Double executionMs(UUID analysisId, PlanKind kind, String candidateId) {
        return plans.findByAnalysisIdAndKindAndCandidateId(analysisId, kind, candidateId)
                .map(AnalysisPlan::getSummaryJson)
                .map(this::number)
                .orElse(null);
    }

    private Double number(String summaryJson) {
        try {
            JsonNode ms = jsonMapper.readTree(summaryJson).path("executionTimeMs");
            return ms.isNumber() ? ms.asDouble() : null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Rewrite 결과의 그 후보 성능 비교, 대표 후보면 보고서 원문의 성능 비교도 본다 */
    private double[] agentMs(AnalysisReport r, String candidateId) {
        Optional<JsonNode> verification = RewriteCandidates.find(reportService.rewriteResult(r), candidateId)
                .map(RewriteCandidates.Entry::verification);
        double[] fromCandidate = verification.map(v -> pair(v.path("original_ms"), v.path("candidate_ms"))).orElse(null);
        if (fromCandidate != null || !RewriteCandidates.PRIMARY.equals(candidateId)) {
            return fromCandidate;
        }
        try {
            JsonNode perf = reportService.rawReport(r).path("performance");
            return pair(perf.path("original_ms"), perf.path("candidate_ms"));
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static double[] pair(JsonNode original, JsonNode candidate) {
        return original.isNumber() && candidate.isNumber()
                ? new double[] {original.asDouble(), candidate.asDouble()} : null;
    }

    private static TuningEffectResponse.Summary summary(List<Effect> effects) {
        List<Effect> measured = effects.stream().filter(e -> e.savedMs() != null).toList();
        double saved = measured.stream().mapToDouble(Effect::savedMs).sum();
        List<Double> pcts = measured.stream().map(Effect::pct).filter(p -> p != null).toList();
        Double avg = pcts.isEmpty() ? null : round(pcts.stream().mapToDouble(Double::doubleValue).average().orElse(0));
        return new TuningEffectResponse.Summary(effects.size(), measured.size(), round(saved), avg);
    }

    private static List<TuningEffectResponse.Day> days(List<Effect> effects, LocalDate start, LocalDate end) {
        Map<LocalDate, int[]> counts = new HashMap<>();
        Map<LocalDate, Double> saved = new HashMap<>();
        for (Effect e : effects) {
            LocalDate day = e.approvedAt().atZone(SEOUL).toLocalDate();
            counts.computeIfAbsent(day, d -> new int[1])[0]++;
            if (e.savedMs() != null) {
                saved.merge(day, e.savedMs(), Double::sum);
            }
        }
        List<TuningEffectResponse.Day> days = new ArrayList<>();
        int cumCount = 0;
        double cumSaved = 0;
        for (LocalDate d = start; !d.isAfter(end); d = d.plusDays(1)) {
            int count = counts.containsKey(d) ? counts.get(d)[0] : 0;
            double s = saved.getOrDefault(d, 0.0);
            cumCount += count;
            cumSaved += s;
            days.add(new TuningEffectResponse.Day(d, count, round(s), cumCount, round(cumSaved)));
        }
        return days;
    }

    private static double round(double v) {
        return Math.round(v * 10) / 10.0;
    }

    private record Effect(Instant approvedAt, Double savedMs, Double pct, TuningEffectResponse.Item item) {
    }
}
