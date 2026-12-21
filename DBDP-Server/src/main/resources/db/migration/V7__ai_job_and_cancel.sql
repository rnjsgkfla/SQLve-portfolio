-- AI 에이전트 작업 추적과 분석 취소 (이슈 #45)

-- 사용자가 취소한 분석
alter table analysis_request drop constraint ck_analysis_request_status;
alter table analysis_request
    add constraint ck_analysis_request_status
        check (status in ('PENDING', 'RUNNING', 'DONE', 'FAILED', 'CANCELLED'));

-- 분석 1건이 맡긴 AI 에이전트 작업. 접수 id와 상태, 끝난 뒤 응답 원문(dba_report, rewrite_request, usage, error)을 남긴다.
-- 토큰은 에이전트가 응답에서 빼므로 원문에 없다.
create table analysis_ai_job (
    analysis_id uuid primary key references analysis_request (id) on delete cascade,
    agent       varchar(30)  not null,          -- query_check
    external_id varchar(100) not null,          -- 에이전트 작업 id (qc_...)
    status      varchar(20)  not null,          -- queued / running / done / failed / cancelled
    error_code  varchar(50),
    result_json jsonb,
    created_at  timestamptz  not null,
    updated_at  timestamptz  not null
);
