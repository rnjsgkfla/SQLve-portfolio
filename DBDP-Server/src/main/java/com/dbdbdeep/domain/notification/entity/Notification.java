package com.dbdbdeep.domain.notification.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** 직원 한 명에게 간 앱 알림 */
@Entity
@Table(name = "notification")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Notification {

    @Id
    private UUID id;

    @Column(name = "recipient_no", nullable = false, length = 20, updatable = false)
    private String recipientNo;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 40, updatable = false)
    private NotificationKind kind;

    @Column(nullable = false, length = 200, updatable = false)
    private String title;

    @Column(length = 500, updatable = false)
    private String body;

    @Column(name = "link_type", length = 20, updatable = false)
    private String linkType;

    @Column(name = "link_id", updatable = false)
    private UUID linkId;

    @Column(name = "actor_no", length = 20, updatable = false)
    private String actorNo;

    @Column(name = "read_at")
    private Instant readAt;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    public static Notification of(String recipientNo, NotificationKind kind, String title, String body,
                                  String linkType, UUID linkId, String actorNo, Instant now) {
        Notification n = new Notification();
        n.id = UUID.randomUUID();
        n.recipientNo = recipientNo;
        n.kind = kind;
        n.title = cut(title, 200);
        n.body = cut(body, 500);
        n.linkType = linkType;
        n.linkId = linkId;
        n.actorNo = actorNo;
        n.createdAt = now;
        return n;
    }

    public void read(Instant now) {
        if (readAt == null) {
            readAt = now;
        }
    }

    private static String cut(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max - 1) + "…";
    }
}
