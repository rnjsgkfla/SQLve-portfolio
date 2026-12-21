-- Query Check 이력 근거(#126). 수집만 하고, 조회 API와 MCP 도구는 본측정 뒤에 붙인다.
-- lock_wait_sample·table_sample은 7일 보관. watched_query는 분석 뒤 30일 동안 관심 쿼리로 본다(다시 분석하면 연장).

-- 관심 쿼리: 분석한 SQL은 상위 10개 밖이어도 query_sample에 매분 남긴다.
-- 같은 문장도 상수로 실행했는지, 바인드로 실행했는지(바인드 형까지)에 따라 queryid가 다르다. 그래서 분석할 때는
-- EXPLAIN (VERBOSE)의 Query Identifier(상수로 실행한 queryid)를 넣고, 수집할 때 pg_stat_statements 문장의 지문이
-- 같은 다른 queryid를 찾으면 같은 fingerprint로 한 행 더 넣는다.
create table watched_query (
    connection_id uuid         not null references db_connection (id) on delete cascade,
    query_id      bigint       not null,   -- pg_stat_statements.queryid
    fingerprint   varchar(32)  not null,   -- SqlFingerprint: 상수·파라미터·서식을 뺀 문장의 해시. 한 분석의 queryid들을 묶는다
    reason        varchar(20)  not null,   -- ANALYSIS
    created_at    timestamptz  not null default now(),
    expires_at    timestamptz  not null,   -- 다시 분석하면 늘어난다
    primary key (connection_id, query_id),
    constraint ck_watched_query_reason check (reason in ('ANALYSIS'))
);
create index ix_watched_query_expires_at on watched_query (expires_at);
create index ix_watched_query_fingerprint on watched_query (connection_id, fingerprint);

-- 락 대기: 15초마다 기다리는 세션만 저장한다. SQL 문장은 저장하지 않고 query_id만 남긴다
create table lock_wait_sample (
    connection_id uuid             not null references db_connection (id) on delete cascade,
    sampled_at    timestamptz      not null,   -- 대상 DB 시각(한 번 수집한 행은 모두 같은 값)
    pid           integer          not null,   -- 기다리는 세션
    username      varchar(63),
    query_id      bigint,                      -- 기다리는 쿼리(compute_query_id가 꺼져 있으면 null)
    lock_type     varchar(20)      not null,   -- relation, transactionid, tuple ...
    lock_mode     varchar(40)      not null,
    relation      varchar(200),                -- schema.table. 행 잠금은 같은 세션의 tuple 잠금에서 찾는다
    wait_ms       double precision not null,   -- 이 시각까지 기다린 시간
    -- 막은 세션 [{pid, queryId, username, state, xactMs}]. 오래 기다린 상위 20개 세션만 채우고 나머지는 null이다
    -- (pg_blocking_pids는 락 관리자를 잠깐 독점한다). queryId는 막은 세션의 "마지막" 쿼리다: idle in transaction이면
    -- 락을 잡은 문장이 아니라 그 뒤에 실행한 문장일 수 있다
    blockers      jsonb,
    primary key (connection_id, sampled_at, pid)
);
create index ix_lock_wait_sample_sampled_at on lock_wait_sample (sampled_at);
create index ix_lock_wait_sample_relation on lock_wait_sample (connection_id, relation, sampled_at);

-- 테이블 활동: 1분마다 pg_stat_user_tables 값. 직전 수집과 값이 같은 테이블은 저장하지 않고, 매시 첫 수집과
-- source가 바뀐 때만 모두 저장한다. 조회할 때 행이 없는 분은 직전 값 그대로로 보고(구간 시작보다 최대 1시간 앞 행까지 읽는다),
-- 추이는 구간 차이로 계산한다. 테이블 하나만 통계를 초기화하면 source로 못 알아챌 수 있어 누적값이 줄어든 구간은 끊는다
create table table_sample (
    connection_id       uuid        not null references db_connection (id) on delete cascade,
    sampled_at          timestamptz not null,   -- 대상 DB 시각(한 번 수집한 행은 모두 같은 값)
    source              varchar(80) not null,   -- 서버 시작 시각/DB oid/DB 통계 초기화 시각. 바뀌면 누적값이 초기화된 것
    relid               bigint      not null,   -- 테이블 oid. 이름이 바뀌어도 이어진다
    schema_name         varchar(63) not null,
    table_name          varchar(63) not null,
    seq_scan            bigint      not null,
    idx_scan            bigint      not null,
    n_tup_ins           bigint      not null,
    n_tup_upd           bigint      not null,
    n_tup_del           bigint      not null,
    n_dead_tup          bigint      not null,   -- 아래 셋과 함께 누적값이 아니라 그 시각 값
    n_mod_since_analyze bigint      not null,   -- 마지막 ANALYZE 뒤 바뀐 행 수(통계가 오래됐는지)
    analyzed_at         timestamptz,            -- greatest(last_analyze, last_autoanalyze)
    size_bytes          bigint      not null,   -- relpages × block_size. 잠금 없이 읽는 추정치(마지막 VACUUM·ANALYZE 기준)
    primary key (connection_id, sampled_at, relid)
);
create index ix_table_sample_sampled_at on table_sample (sampled_at);
