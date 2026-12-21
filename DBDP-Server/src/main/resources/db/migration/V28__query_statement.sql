-- 쿼리 문장 목록(#159, #126 남은 범위). 1분 수집에서 처음 보는 queryid의 문장을 한 번 읽어 남기고, 그 뒤로는 마지막으로 본 시각만 고친다.
-- 상위 10개 밖의 쿼리도 "이 테이블을 쓰는 쿼리", "이 쿼리가 막은 쿼리"의 문장으로 찾을 수 있게 한다. 마지막으로 본 지 7일 지나면 지운다.
create table query_statement (
    connection_id uuid         not null references db_connection (id) on delete cascade,
    query_id      bigint       not null,   -- pg_stat_statements.queryid
    query         text         not null,   -- pg_stat_statements 문장(상수는 $n), 앞 500자
    fingerprint   varchar(32),             -- SqlFingerprint(전체 문장 기준). 나눌 수 없는 문장이면 null
    command       varchar(20)  not null,   -- 명령(select, update, alter ...). WITH면 본문 명령
    tables        text[]       not null,   -- 쓰는 테이블(SqlTables). 문장에 쓴 그대로 schema.table 또는 table
    first_seen    timestamptz  not null,   -- 처음 읽은 수집 시각(대상 DB 시각)
    last_seen     timestamptz  not null,   -- 마지막으로 실행이 늘어난 수집 시각
    primary key (connection_id, query_id)
);
create index ix_query_statement_last_seen on query_statement (last_seen);
create index ix_query_statement_fingerprint on query_statement (connection_id, fingerprint);
create index ix_query_statement_tables on query_statement using gin (tables);
