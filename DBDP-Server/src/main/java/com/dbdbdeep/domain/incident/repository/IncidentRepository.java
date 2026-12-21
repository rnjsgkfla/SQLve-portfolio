package com.dbdbdeep.domain.incident.repository;

import com.dbdbdeep.domain.incident.entity.Incident;
import com.dbdbdeep.domain.incident.entity.IncidentStatus;
import java.util.Collection;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface IncidentRepository extends JpaRepository<Incident, UUID> {

    Page<Incident> findAllByOrderByCreatedAtDesc(Pageable pageable);

    /** 진행 중인 자동 장애(대상별 최대 1건) */
    Optional<Incident> findFirstBySourceAndResolvedAtIsNullOrderByDetectedAtDesc(String source);

    /** 진행 중인 자동 장애가 있는지(장애 중에는 분석의 실측을 건너뛴다) */
    boolean existsBySourceAndResolvedAtIsNull(String source);

    /** 마지막으로 진단을 접수한 자동 장애(대상별 30분 상한) */
    Optional<Incident> findFirstBySourceAndAgentIdIsNotNullOrderByCreatedAtDesc(String source);

    boolean existsByStatus(IncidentStatus status);

    /** 연결 삭제 전 확인: 이 연결들에 해결되지 않은 장애가 있는지(#206) */
    boolean existsByConnectionIdInAndResolvedAtIsNull(Collection<UUID> connectionIds);
}
