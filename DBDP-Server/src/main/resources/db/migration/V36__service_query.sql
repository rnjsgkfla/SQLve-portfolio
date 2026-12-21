-- 서비스 쿼리 목록(쿼리 불러오기). 이름(V34 service_query_name)에 문장과 폴더를 더해 한 테이블로 합친다.
-- 서비스 + 지문 하나가 한 줄: 값만 다른 실행, 스테이징·운영 실행, 가져오기로 넣은 문장과 나중에 실행된 문장이 한 줄로 모인다.
-- 이름처럼 계속 보관한다(실행 기록 query_statement는 7일). 실행 전 쿼리(가져오기)도 들어갈 수 있다.
create table service_query (
    service_id  uuid         not null references db_service (id) on delete cascade,
    fingerprint varchar(32)  not null,   -- SqlFingerprint
    name        varchar(100) not null,   -- JPA식 이름. 백엔드가 짓거나 가져오기로 넣는다
    sql         text,                    -- pg_stat_statements 전체 문장(상수는 $n) 또는 가져온 $n 틀. 실제 값이 든 문장은 넣지 않는다
    folder      varchar(50),             -- 화면 폴더. null은 미분류(자동 이름)
    created_at  timestamptz  not null default now(),
    primary key (service_id, fingerprint),
    -- 폴더가 다르면 같은 이름(findAll)을 허용. 미분류(null)끼리도 이름은 겹치지 않는다(PG15+)
    constraint uq_service_query_folder_name unique nulls not distinct (service_id, folder, name)
);
create index ix_service_query_folder on service_query (service_id, folder);

-- 기존 이름을 옮긴다. 문장은 저장본이 500자에서 잘리므로 500자 미만(잘리지 않은 것)만 쓰고, 나머지는 수집기가 다음에 볼 때 채운다
insert into service_query (service_id, fingerprint, name, sql, created_at)
select n.service_id, n.fingerprint, n.name,
       (select qs.query from query_statement qs join db_connection c on c.id = qs.connection_id
         where c.service_id = n.service_id and qs.fingerprint = n.fingerprint and length(qs.query) < 500
         order by qs.last_seen desc limit 1),
       n.created_at
  from service_query_name n;

drop table service_query_name;
