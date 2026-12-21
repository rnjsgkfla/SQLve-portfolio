package com.dbdbdeep.domain.notification.controller;

import com.dbdbdeep.domain.notification.dto.NotificationPage;
import com.dbdbdeep.domain.notification.dto.NotificationView;
import com.dbdbdeep.domain.notification.service.NotificationService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.security.Principal;
import java.util.Map;
import java.util.UUID;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Tag(name = "알림", description = "헤더 종 알림(#108). 로그인한 직원 본인의 알림만")
@Validated
@RestController
@RequestMapping("/api/notifications")
public class NotificationController {

    private final NotificationService notifications;

    public NotificationController(NotificationService notifications) {
        this.notifications = notifications;
    }

    @Operation(summary = "내 알림 목록", description = "최신순. unreadOnly=true면 안 읽은 것만. unreadCount는 종 배지 숫자")
    @GetMapping
    public NotificationPage list(@RequestParam(defaultValue = "false") boolean unreadOnly,
                                 @RequestParam(defaultValue = "0") @Min(0) int page,
                                 @RequestParam(defaultValue = "20") @Min(1) @Max(100) int size, Principal principal) {
        return notifications.list(principal.getName(), unreadOnly, page, size);
    }

    @Operation(summary = "알림 읽음", description = "남의 알림이거나 없으면 404 NOTIFICATION_NOT_FOUND")
    @PostMapping("/{id}/read")
    public NotificationView read(@PathVariable UUID id, Principal principal) {
        return notifications.read(principal.getName(), id);
    }

    @Operation(summary = "모두 읽음")
    @PostMapping("/read-all")
    public Map<String, Integer> readAll(Principal principal) {
        return Map.of("updated", notifications.readAll(principal.getName()));
    }
}
