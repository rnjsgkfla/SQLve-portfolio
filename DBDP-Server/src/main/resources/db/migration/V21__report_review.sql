-- 보고서 화면(#91): 개발자가 보고서로 내보내고(제목·표시 번호), DBA에게 요청하고, DBA가 결정한다.
-- 내보내지 않은 자동 생성 보고서는 exported_at이 null이고 목록에 나오지 않는다.
alter table analysis_report
    add column title          varchar(200),
    add column display_no     varchar(20),                -- RPT-MMDD-NNN (서울 기준 내보낸 날)
    add column status         varchar(20),                -- DRAFT / PENDING / TUNING_REQUESTED / HOLD / REJECTED / APPROVED / NO_ACTION / TUNING_STARTED
    add column exported_by    varchar(20),                -- 내보낸 직원 사번(요청자)
    add column exported_at    timestamptz,
    add column requested_at   timestamptz,
    add column request_memo   varchar(1000),
    add column decided_by     varchar(20),                -- 마지막으로 결정한 DBA 사번
    add column updated_at     timestamptz,
    add column lock_version   int not null default 0,     -- 동시 결정: 먼저 저장한 쪽만 성공
    add constraint uq_analysis_report_display_no unique (display_no),
    add constraint ck_analysis_report_status check (status in
        ('DRAFT', 'PENDING', 'TUNING_REQUESTED', 'HOLD', 'REJECTED', 'APPROVED', 'NO_ACTION', 'TUNING_STARTED'));

create index ix_analysis_report_exported_by on analysis_report (exported_by, updated_at desc);
create index ix_analysis_report_status on analysis_report (status, requested_at desc);

-- 요청·취소·결정 이력(시간순 전체)
create table report_decision (
    id             bigserial    primary key,
    report_id      uuid         not null references analysis_report (report_id) on delete cascade,
    actor_no       varchar(20)  not null,
    choice         varchar(20)  not null,                 -- REQUEST / CANCEL / HOLD / REJECT / APPROVE / NO_ACTION / START_TUNING
    comment        varchar(1000),
    report_version int          not null,
    target_hash    varchar(80),
    decided_at     timestamptz  not null,
    constraint ck_report_decision_choice check (choice in
        ('REQUEST', 'CANCEL', 'HOLD', 'REJECT', 'APPROVE', 'NO_ACTION', 'START_TUNING'))
);
create index ix_report_decision_report on report_decision (report_id, decided_at);
