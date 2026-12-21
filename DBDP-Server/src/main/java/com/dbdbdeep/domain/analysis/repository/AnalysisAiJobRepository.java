package com.dbdbdeep.domain.analysis.repository;

import com.dbdbdeep.domain.analysis.entity.AnalysisAiJob;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AnalysisAiJobRepository extends JpaRepository<AnalysisAiJob, UUID> {
}
