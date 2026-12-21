package com.dbdbdeep.domain.dbservice.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;

/** 서비스(#183): 스테이징·운영 연결 한 쌍의 묶음. 서비스 선택 화면 카드 1장 */
@Entity
@Table(name = "db_service")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class DbService {

    @Id
    private UUID id;

    @Column(nullable = false, length = 50)
    private String name;

    @Column(length = 200)
    private String description;

    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @UpdateTimestamp
    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    public static DbService create(String name, String description) {
        return create(UUID.randomUUID(), name, description);
    }

    /** 한 건 등록(POST /api/connections)은 연결 id를 서비스 id로 쓴다(이관한 기존 연결과 같은 규칙) */
    public static DbService create(UUID id, String name, String description) {
        DbService s = new DbService();
        s.id = id;
        s.name = name;
        s.description = description;
        return s;
    }
}
