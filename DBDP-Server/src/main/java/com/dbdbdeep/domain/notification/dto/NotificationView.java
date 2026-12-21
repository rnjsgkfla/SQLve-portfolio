package com.dbdbdeep.domain.notification.dto;

import com.dbdbdeep.domain.notification.entity.Notification;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.UUID;

/** 알림 한 건 */
public record NotificationView(
        UUID id,
        @Schema(description = "REPORT_REQUESTED · REPORT_REQUEST_CANCELLED · REPORT_DECIDED · INCIDENT_DETECTED · "
                + "INCIDENT_REPORT_READY · INCIDENT_RESOLVED") String kind,
        String title,
        @Schema(description = "보충 설명. SQL 원문은 넣지 않는다", nullable = true) String body,
        @Schema(description = "누르면 이동할 대상: REPORT(보고서 id) · INCIDENT(장애 id)", nullable = true) String linkType,
        @Schema(nullable = true) UUID linkId,
        @Schema(description = "알림을 일으킨 직원 사번. 시스템이면 null", nullable = true) String actorNo,
        @Schema(nullable = true) String actorName,
        boolean read,
        Instant createdAt) {

    public static NotificationView of(Notification n, String actorName) {
        return new NotificationView(n.getId(), n.getKind().name(), n.getTitle(), n.getBody(), n.getLinkType(),
                n.getLinkId(), n.getActorNo(), actorName, n.getReadAt() != null, n.getCreatedAt());
    }
}
