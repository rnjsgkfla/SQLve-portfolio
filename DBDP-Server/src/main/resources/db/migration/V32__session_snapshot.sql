-- 튄 구간 시점의 활성 세션(#178): 1분마다 연결별 세션 상태(오래 실행 중·락 대기·방치된 트랜잭션)를 저장한다.
-- 쿼리 문장은 상수를 가린 값, 앞 500자만. 보관 7일
create table session_snapshot (
    id            bigserial   primary key,
    connection_id uuid        not null references db_connection (id) on delete cascade,
    sampled_at    timestamptz not null,
    sessions_json jsonb       not null
);
create index ix_session_snapshot_conn_at on session_snapshot (connection_id, sampled_at);
