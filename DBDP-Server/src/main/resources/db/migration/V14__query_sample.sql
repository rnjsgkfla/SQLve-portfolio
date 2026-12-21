-- 대시보드 튄 구간의 원인 쿼리용. 1분마다 비중이 큰 쿼리의 증가분과 전체 합계를 저장한다.
-- 설계 문서는 전체 쿼리(최대 5,000행)를 저장하지만, 지표별 상위 10개와 합계만 남겨 하루 저장량을 줄인다.
create table query_sample (
    connection_id uuid             not null references db_connection (id) on delete cascade,
    sampled_at    timestamptz      not null,   -- 증가분을 잰 끝 시각(대상 DB 시각)
    query_id      bigint           not null,   -- pg_stat_statements.queryid. 0은 전체 합계
    username      varchar(63)      not null,   -- 합계 행은 빈 문자열
    query         text,                        -- 상수를 $n으로 바꾼 문장(앞 500자). 합계 행은 null
    calls         bigint           not null,
    exec_ms       double precision not null,
    blks_read     bigint           not null,
    primary key (connection_id, sampled_at, query_id, username)
);
create index ix_query_sample_sampled_at on query_sample (sampled_at);
