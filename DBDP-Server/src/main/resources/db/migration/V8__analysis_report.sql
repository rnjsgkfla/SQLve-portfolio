-- 공통 Report Builder 보고서 (이슈 #50, #27)

-- 보고서 entry.target_id·environment. 에이전트 원본의 대상과 같아야 해서 접수 때 도구 세션 값을 남긴다.
alter table analysis_ai_job add column target_id varchar(100);
alter table analysis_ai_job add column environment varchar(20);

-- Builder가 만든 보고서 원문. Builder는 상태를 저장하지 않으므로 백엔드가 ID·버전·시각을 정해 보내고 결과를 보관한다.
create table analysis_report (
    report_id            uuid primary key,
    analysis_id          uuid         not null references analysis_request (id) on delete cascade,
    report_version       int          not null,
    source_type          varchar(20)  not null,  -- query_check / monitoring / rewrite
    source_id            varchar(100) not null,  -- 에이전트 작업 id 또는 Rewrite handoff_id
    report_json          jsonb        not null,
    -- 승인 대상 후보의 해시(approval_target.target_hash). 후보가 없으면 null
    approval_target_hash varchar(80),
    created_at           timestamptz  not null,
    -- 같은 작업을 다시 보내도 보고서가 하나만 남게 한다
    constraint uq_analysis_report_source unique (source_type, source_id, report_version)
);
create index ix_analysis_report_analysis on analysis_report (analysis_id);
create index ix_analysis_report_created on analysis_report (created_at desc);
