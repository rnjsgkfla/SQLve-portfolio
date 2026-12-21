-- #136: pg_stat_statements 문장은 상수가 $n이라 분석할 수 없다. 같은 query_id로 실행 중이던 세션의 실제 문장을 쿼리별 1건 둔다(최근 것으로 갱신, 7일)
create table query_example (
    connection_id uuid        not null references db_connection (id) on delete cascade,
    query_id      bigint      not null,
    sql_text      text        not null,
    captured_at   timestamptz not null,
    primary key (connection_id, query_id)
);

comment on table query_example is '대시보드 Top·산점도 분석용 실제 SQL 예시(pg_stat_activity에서 잡은 상수 든 문장)';
