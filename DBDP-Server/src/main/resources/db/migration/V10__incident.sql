-- 운영 진단 요청과 Monitoring Agent 작업 (이슈 #50, #46)

-- 사용자가 화면에서 증상을 적어 맡긴 운영 진단. 대상은 기본 대상 DB(도구 세션의 대상)
create table incident (
    id            uuid primary key,
    symptom       text         not null,         -- 증상 설명 (alert.text, 최대 4000자)
    sql_text      text,                          -- 의심 SQL (alert.sql)
    severity      varchar(20),                   -- 예: P1
    status        varchar(20)  not null,
    requested_by  varchar(20)  not null,         -- 요청한 직원 사번
    agent_id      varchar(100),                  -- Monitoring Agent 진단 id (dg_...)
    agent_status  varchar(20),                   -- queued / running / done / failed / cancelled
    error_code    varchar(50),
    error_message text,
    target_id     varchar(100),
    environment   varchar(20),
    result_json   jsonb,                         -- GET /v1/diagnoses/{id} 응답 원문(report, route, usage, error)
    created_at    timestamptz  not null,
    updated_at    timestamptz  not null,
    constraint ck_incident_status check (status in ('RUNNING', 'DONE', 'FAILED', 'CANCELLED'))
);
create index ix_incident_created on incident (created_at desc);

-- 보고서는 분석 또는 운영 진단 중 하나에 속한다
alter table analysis_report alter column analysis_id drop not null;
alter table analysis_report add column incident_id uuid references incident (id) on delete cascade;
alter table analysis_report
    add constraint ck_analysis_report_owner check (num_nonnulls(analysis_id, incident_id) = 1);
create index ix_analysis_report_incident on analysis_report (incident_id);
