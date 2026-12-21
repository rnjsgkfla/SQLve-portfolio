package com.dbdbdeep.domain.report.repository;

import com.dbdbdeep.domain.report.entity.DecisionChoice;
import com.dbdbdeep.domain.report.entity.ReportDecision;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ReportDecisionRepository extends JpaRepository<ReportDecision, Long> {

    List<ReportDecision> findByReportIdOrderByDecidedAtAscIdAsc(UUID reportId);

    /** 튜닝 효과 집계(#177): 기간 안의 특정 결정 */
    List<ReportDecision> findByChoiceAndDecidedAtGreaterThanEqualAndDecidedAtLessThan(DecisionChoice choice,
                                                                                     Instant from, Instant to);
}
