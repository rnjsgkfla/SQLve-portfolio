package com.dbdbdeep.domain.analysis.repository;

import com.dbdbdeep.domain.analysis.entity.AnalysisAiResult;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AnalysisAiResultRepository extends JpaRepository<AnalysisAiResult, UUID> {
}
