-- 쿼리 이름(#163). 에이전트(Monitoring·Query Check·Rewrite 보고서)가 붙인 짧은 이름을 대상·쿼리 id마다 하나 남긴다.
-- 먼저 생긴 이름을 지키고(나중 이름으로 덮어쓰지 않음) 지우지 않는다. 대상은 등록한 연결 id 또는 기본 대상 "default"
create table query_name (
    target     varchar(64)  not null,   -- db_connection.id 문자열 또는 default
    query_id   bigint       not null,   -- pg_stat_statements.queryid
    name       varchar(100) not null,
    source     varchar(20)  not null,   -- 이름을 붙인 보고서의 source_type(query_check·rewrite·monitoring)
    created_at timestamptz  not null default now(),
    primary key (target, query_id)
);
