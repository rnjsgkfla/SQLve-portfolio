-- 앱 알림(#108). 헤더 종 목록. 개발자 ↔ DBA 보고서 요청·결정, 장애 감지·진단·회복
create table notification (
    id           uuid primary key,
    recipient_no varchar(20)  not null references employee (employee_no) on delete cascade, -- 받는 직원 사번
    kind         varchar(40)  not null,           -- REPORT_REQUESTED, REPORT_DECIDED, INCIDENT_DETECTED ...
    title        varchar(200) not null,           -- SQL 원문·값은 넣지 않는다(보고서 번호·제목·상태만)
    body         varchar(500),
    link_type    varchar(20),                     -- REPORT · INCIDENT
    link_id      uuid,
    actor_no     varchar(20),                     -- 알림을 일으킨 직원(시스템이면 null)
    read_at      timestamptz,
    created_at   timestamptz  not null
);
create index ix_notification_recipient on notification (recipient_no, created_at desc);
create index ix_notification_unread on notification (recipient_no) where read_at is null;

-- 직원 이메일(외부 발송 채널용). 개인 메일은 레포에 넣지 않고 운영 DB에서 직접 채운다
alter table employee add column email varchar(200);
alter table incident add column connection_id uuid; -- 진단 대상 등록 연결(#121). null이면 기본 대상
