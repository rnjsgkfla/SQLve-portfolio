package com.dbdbdeep.domain.plan.repository;

import com.dbdbdeep.domain.plan.entity.AnalysisPlan;
import com.dbdbdeep.domain.plan.entity.PlanKind;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AnalysisPlanRepository extends JpaRepository<AnalysisPlan, Long> {

    Optional<AnalysisPlan> findByAnalysisIdAndKindAndCandidateId(UUID analysisId, PlanKind kind, String candidateId);

    /** 원본 계획, 또는 대표 후보("1")의 후보 계획 */
    default Optional<AnalysisPlan> findByAnalysisIdAndKind(UUID analysisId, PlanKind kind) {
        return findByAnalysisIdAndKindAndCandidateId(analysisId, kind, kind == PlanKind.CANDIDATE_MEASURED ? "1" : "");
    }
}
