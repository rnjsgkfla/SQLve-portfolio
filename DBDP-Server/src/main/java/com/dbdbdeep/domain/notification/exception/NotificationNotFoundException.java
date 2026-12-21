package com.dbdbdeep.domain.notification.exception;

import com.dbdbdeep.global.exception.BusinessException;
import org.springframework.http.HttpStatus;

/** 없는 알림이거나 다른 직원의 알림 */
public class NotificationNotFoundException extends BusinessException {

    public NotificationNotFoundException() {
        super(HttpStatus.NOT_FOUND, "NOTIFICATION_NOT_FOUND", "알림을 찾을 수 없습니다.");
    }
}
