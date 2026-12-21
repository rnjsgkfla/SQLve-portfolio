package com.dbdbdeep.domain.notification.service;

import com.dbdbdeep.domain.auth.entity.Employee;
import com.dbdbdeep.domain.auth.entity.EmployeeRole;
import com.dbdbdeep.domain.auth.repository.EmployeeRepository;
import com.dbdbdeep.domain.notification.dto.NotificationPage;
import com.dbdbdeep.domain.notification.dto.NotificationView;
import com.dbdbdeep.domain.notification.entity.Notification;
import com.dbdbdeep.domain.notification.entity.NotificationKind;
import com.dbdbdeep.domain.notification.exception.NotificationNotFoundException;
import com.dbdbdeep.domain.notification.repository.NotificationRepository;
import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 앱 알림(#108). 개발자 ↔ DBA 사이의 보고서 요청·결정과 장애를 받는 사람에게 남긴다.
 * <ul>
 *   <li>개발자가 검토 요청·요청 취소 → DBA 전원</li>
 *   <li>DBA 결정 → 그 보고서를 요청한 개발자</li>
 *   <li>장애 감지·진단 보고서 도착·회복 → DBA 전원</li>
 * </ul>
 * 알림을 일으킨 본인에게는 보내지 않는다. 알림 저장·외부 발송이 실패해도 원래 흐름(요청·결정·감지)은 성공한다.
 */
@Slf4j
@Service
public class NotificationService {

    public static final String LINK_REPORT = "REPORT";
    public static final String LINK_INCIDENT = "INCIDENT";

    private final NotificationRepository notifications;
    private final EmployeeRepository employees;
    private final ObjectProvider<Notifier> notifiers;
    private final Clock clock;

    @Autowired
    public NotificationService(NotificationRepository notifications, EmployeeRepository employees,
                               ObjectProvider<Notifier> notifiers) {
        this(notifications, employees, notifiers, Clock.systemUTC());
    }

    NotificationService(NotificationRepository notifications, EmployeeRepository employees,
                        ObjectProvider<Notifier> notifiers, Clock clock) {
        this.notifications = notifications;
        this.employees = employees;
        this.notifiers = notifiers;
        this.clock = clock;
    }

    /** DBA 전원(사용 중인 계정, actor 본인 제외) */
    public void toDbas(NotificationKind kind, String title, String body, String linkType, UUID linkId, String actorNo) {
        List<String> dbas = employees.findAll().stream()
                .filter(e -> e.isEnabled() && e.getRole() == EmployeeRole.DBA)
                .map(Employee::getEmployeeNo).filter(no -> !no.equals(actorNo)).toList();
        send(dbas, kind, title, body, linkType, linkId, actorNo);
    }

    /** 한 직원(actor 본인이거나 없는 직원이면 보내지 않음) */
    public void to(String recipientNo, NotificationKind kind, String title, String body, String linkType,
                   UUID linkId, String actorNo) {
        if (recipientNo == null || recipientNo.equals(actorNo)
                || employees.findByEmployeeNo(recipientNo).filter(Employee::isEnabled).isEmpty()) {
            return;
        }
        send(List.of(recipientNo), kind, title, body, linkType, linkId, actorNo);
    }

    private void send(List<String> recipients, NotificationKind kind, String title, String body, String linkType,
                      UUID linkId, String actorNo) {
        Instant now = clock.instant();
        for (String no : recipients) {
            try {
                Notification n = notifications.save(Notification.of(no, kind, title, body, linkType, linkId, actorNo, now));
                external(n);
            } catch (RuntimeException e) {
                log.warn("알림 저장 실패: kind={}, recipient={}", kind, no, e);
            }
        }
    }

    /** 외부 채널. 이메일이 없거나 채널이 없으면 건너뛴다 */
    private void external(Notification n) {
        Notifier notifier = notifiers.getIfAvailable();
        if (notifier == null) {
            return;
        }
        String email = employees.findByEmployeeNo(n.getRecipientNo()).map(Employee::getEmail).orElse(null);
        if (email == null || email.isBlank()) {
            return;
        }
        try {
            notifier.send(n, email);
        } catch (RuntimeException e) {
            log.warn("외부 알림 발송 실패: id={}, kind={}", n.getId(), n.getKind(), e);
        }
    }

    // ---------- 조회·읽음 ----------

    @Transactional(readOnly = true)
    public NotificationPage list(String viewer, boolean unreadOnly, int page, int size) {
        PageRequest p = PageRequest.of(page, size);
        var result = unreadOnly ? notifications.findByRecipientNoAndReadAtIsNullOrderByCreatedAtDesc(viewer, p)
                : notifications.findByRecipientNoOrderByCreatedAtDesc(viewer, p);
        List<String> actors = result.getContent().stream().map(Notification::getActorNo).filter(Objects::nonNull)
                .distinct().toList();
        var names = new java.util.HashMap<String, String>();
        actors.forEach(no -> employees.findByEmployeeNo(no).ifPresent(e -> names.put(no, e.getName())));
        return new NotificationPage(result.getContent().stream()
                .map(n -> NotificationView.of(n, names.get(n.getActorNo()))).toList(),
                notifications.countByRecipientNoAndReadAtIsNull(viewer), page, size, result.getTotalElements());
    }

    @Transactional
    public NotificationView read(String viewer, UUID id) {
        Notification n = notifications.findByIdAndRecipientNo(id, viewer).orElseThrow(NotificationNotFoundException::new);
        n.read(clock.instant());
        return NotificationView.of(n, null);
    }

    @Transactional
    public int readAll(String viewer) {
        return notifications.markAllRead(viewer, clock.instant());
    }
}
