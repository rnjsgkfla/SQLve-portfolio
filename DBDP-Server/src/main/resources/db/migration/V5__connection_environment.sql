-- 연결마다 운영/스테이징을 구분한다 (이슈 #36)
-- 운영이면 실측(EXPLAIN ANALYZE)을 하지 않는다. 기존 연결은 안전하게 운영으로 본다.
alter table db_connection
    add column environment varchar(20) not null default 'PRODUCTION';
