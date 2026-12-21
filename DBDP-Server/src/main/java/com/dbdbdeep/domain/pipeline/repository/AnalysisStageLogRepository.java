package com.dbdbdeep.domain.pipeline.repository;

import com.dbdbdeep.domain.pipeline.entity.AnalysisStage;
import com.dbdbdeep.domain.pipeline.entity.AnalysisStageLog;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AnalysisStageLogRepository extends JpaRepository<AnalysisStageLog, Long> {

    List<AnalysisStageLog> findByAnalysisIdOrderBySeq(UUID analysisId);

    Optional<AnalysisStageLog> findByAnalysisIdAndStage(UUID analysisId, AnalysisStage stage);
}
