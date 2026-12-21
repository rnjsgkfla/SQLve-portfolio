package com.dbdbdeep.domain.report.repository;

import com.dbdbdeep.domain.report.entity.ReportStageInput;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ReportStageInputRepository extends JpaRepository<ReportStageInput, UUID> {
}
