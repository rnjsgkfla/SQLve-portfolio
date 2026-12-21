-- 보고서 속 쿼리 원문을 처음 찾은 때 고정한다(#217).
-- query_example·query_statement는 7일이 지나면 지워져서, 오래된 보고서는 영향받는 쿼리 원문이 비게 된다.
-- 가리기 전 원문을 저장하고, 화면에서 볼 때 가린다.
create table report_query_sql (
    report_id  uuid        not null references analysis_report (report_id) on delete cascade,
    query_id   bigint      not null,
    sql        text        not null,
    sql_kind   varchar(16) not null,   -- EXAMPLE · NORMALIZED
    created_at timestamptz not null default now(),
    primary key (report_id, query_id)
);
