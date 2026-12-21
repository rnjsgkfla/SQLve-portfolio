package com.dbdbdeep.domain.report.repository;

import com.dbdbdeep.domain.report.entity.AnalysisReport;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AnalysisReportRepository extends JpaRepository<AnalysisReport, UUID> {

    Optional<AnalysisReport> findFirstByAnalysisIdOrderByReportVersionDesc(UUID analysisId);

    Optional<AnalysisReport> findFirstByIncidentIdOrderByReportVersionDesc(UUID incidentId);

    Optional<AnalysisReport> findBySourceTypeAndSourceIdAndReportVersion(String sourceType, String sourceId,
                                                                         int reportVersion);

    Page<AnalysisReport> findAllByOrderByCreatedAtDesc(Pageable pageable);
}
