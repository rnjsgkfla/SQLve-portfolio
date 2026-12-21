package com.dbdbdeep.domain.schema.repository;

import com.dbdbdeep.domain.schema.entity.SchemaSnapshot;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SchemaSnapshotRepository extends JpaRepository<SchemaSnapshot, Long> {

    /** 등록한 연결의 최신 버전 */
    Optional<SchemaSnapshot> findTopByConnectionIdOrderByVersionDesc(UUID connectionId);

    /** 기본 대상 DB의 최신 버전 */
    Optional<SchemaSnapshot> findTopByConnectionIdIsNullOrderByVersionDesc();

    Optional<SchemaSnapshot> findByConnectionIdAndVersion(UUID connectionId, int version);

    /** connectionId가 null이면 기본 대상 DB */
    default Optional<SchemaSnapshot> findLatest(UUID connectionId) {
        return connectionId == null ? findTopByConnectionIdIsNullOrderByVersionDesc()
                : findTopByConnectionIdOrderByVersionDesc(connectionId);
    }
}
