-- 대시보드 24시간 추이용. 연결별 누적 카운터를 1분마다 저장하고 두 시점의 차이로 부하를 계산한다.
create table load_sample (
    connection_id uuid             not null references db_connection (id) on delete cascade,
    sampled_at    timestamptz      not null,   -- 대상 DB 시각
    source        varchar(100)     not null,   -- 서버 기동 시각/DB oid. 바뀌면 차이를 계산하지 않는다
    calls         bigint           not null,   -- pg_stat_statements 실행 횟수 합
    exec_ms       double precision not null,   -- pg_stat_statements 실행 시간 합
    commits       bigint           not null,   -- pg_stat_database.xact_commit
    blks_read     bigint           not null,   -- 공유 버퍼에 없어 읽은 블록 수
    blks_hit      bigint           not null,
    temp_bytes    bigint           not null,
    primary key (connection_id, sampled_at)
);
create index ix_load_sample_sampled_at on load_sample (sampled_at);
