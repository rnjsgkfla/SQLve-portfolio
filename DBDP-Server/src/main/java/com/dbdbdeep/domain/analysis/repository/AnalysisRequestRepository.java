package com.dbdbdeep.domain.analysis.repository;

import com.dbdbdeep.domain.analysis.entity.AnalysisRequest;
import com.dbdbdeep.domain.analysis.entity.AnalysisStatus;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface AnalysisRequestRepository extends JpaRepository<AnalysisRequest, UUID> {

    List<AnalysisRequest> findByStatus(AnalysisStatus status);

    /** 연결 삭제 전 확인: 이 연결들로 아직 끝나지 않은 분석이 있는지(#206) */
    boolean existsByConnectionIdInAndStatusIn(Collection<UUID> connectionIds, Collection<AnalysisStatus> statuses);
}
