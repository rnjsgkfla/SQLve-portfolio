package com.dbdbdeep.domain.notification.service;

import com.dbdbdeep.domain.notification.entity.Notification;

/**
 * 외부 발송 채널(메일·슬랙, #108). 앱 알림은 저장만으로 끝나고, 외부 채널은 이 인터페이스 구현을 빈으로 등록하면 쓴다.
 * 채널 선택(SES·SMTP·슬랙)은 인프라와 정한다. 구현은 SQL 원문·값을 보내면 안 된다(제목·본문에는 넣지 않음).
 */
public interface Notifier {

    /** 실패하면 예외. 호출하는 쪽이 로그만 남기고 흐름은 막지 않는다 */
    void send(Notification notification, String recipientEmail);
}
