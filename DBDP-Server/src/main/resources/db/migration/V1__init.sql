-- 디비디비딥 앱 DB 초기 스키마 (MVP 1-A)
-- 분석 요청 1건과 그 결과(실행계획, 단계 로그, AI 결과)를 저장한다.

-- 분석 요청. 사용자가 넣은 SQL과 진행 상태.
create table analysis_request (
    id            uuid primary key,
    sql_text      text        not null,
    sql_hash      varchar(64) not null,           -- sql_text의 SHA-256 (같은 SQL 찾기용)
    status        varchar(20) not null,           -- PENDING / RUNNING / DONE / FAILED
    error_message text,
    created_at    timestamptz not null,
    updated_at    timestamptz not null,
    constraint ck_analysis_request_status check (status in ('PENDING', 'RUNNING', 'DONE', 'FAILED'))
);

-- 앱 재시작 때 RUNNING으로 남은 분석을 찾는 데 쓴다.
create index ix_analysis_request_status on analysis_request (status);
create index ix_analysis_request_sql_hash on analysis_request (sql_hash);

-- 실행계획. 분석 1건에 예상(ESTIMATED) 1개, 실측(MEASURED) 최대 1개.
create table analysis_plan (
    id           bigserial primary key,
    analysis_id  uuid        not null references analysis_request (id) on delete cascade,
    kind         varchar(10) not null,            -- ESTIMATED / MEASURED
    plan_json    jsonb       not null,            -- EXPLAIN 원본
    summary_json jsonb,                           -- 화면용 요약값
    created_at   timestamptz not null,
    constraint uq_analysis_plan unique (analysis_id, kind),
    constraint ck_analysis_plan_kind check (kind in ('ESTIMATED', 'MEASURED'))
);

-- 분석 단계 로그. SSE로 보내는 진행 상황의 원본.
create table analysis_stage_log (
    id          bigserial primary key,
    analysis_id uuid        not null references analysis_request (id) on delete cascade,
    seq         int         not null,
    stage       varchar(30) not null,             -- INPUT_RECEIVED / PLAN_ESTIMATED / PLAN_MEASURED / DIAGNOSIS / VERIFICATION / DONE
    status      varchar(10) not null,             -- STARTED / DONE / FAILED / SKIPPED
    message     text,
    started_at  timestamptz not null,
    finished_at timestamptz,
    constraint uq_analysis_stage_log unique (analysis_id, seq),
    constraint ck_analysis_stage_log_status check (status in ('STARTED', 'DONE', 'FAILED', 'SKIPPED'))
);

-- AI 결과. 형식이 바뀔 수 있어 jsonb로 그대로 저장한다.
create table analysis_ai_result (
    analysis_id       uuid primary key references analysis_request (id) on delete cascade,
    diagnosis_json    jsonb,
    verification_json jsonb,
    created_at        timestamptz not null
);
