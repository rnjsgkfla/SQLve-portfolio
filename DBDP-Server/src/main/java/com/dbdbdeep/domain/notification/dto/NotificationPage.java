package com.dbdbdeep.domain.notification.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import java.util.List;

/** 알림 목록(최신순)과 안 읽은 수(헤더 종 배지) */
public record NotificationPage(List<NotificationView> items, @Schema(description = "안 읽은 알림 수") long unreadCount,
                               int page, int size, long totalElements) {
}
