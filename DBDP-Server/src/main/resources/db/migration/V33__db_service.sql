-- DB 연결을 서비스 단위 스테이징·운영 한 쌍으로 묶는다(#183).
-- 서비스 하나에 역할(environment)별로 연결 하나. SQL 분석·재작성 실측은 스테이징, 모니터링은 운영 연결을 쓴다.
create table db_service (
    id          uuid         primary key,
    name        varchar(50)  not null,
    description varchar(200),
    created_at  timestamptz  not null,
    updated_at  timestamptz  not null,
    constraint uq_db_service_name unique (name)
);

alter table db_connection add column service_id uuid references db_service (id) on delete cascade;

-- 기존 연결은 각각 서비스 하나로 옮긴다. 연결 이름이 유일하므로 서비스 이름도 겹치지 않는다
insert into db_service (id, name, description, created_at, updated_at)
select id, name, description, created_at, now() from db_connection;
update db_connection set service_id = id;

alter table db_connection alter column service_id set not null;
-- 역할은 지금의 environment 값(STAGING · PRODUCTION)을 그대로 쓴다
alter table db_connection add constraint uq_db_connection_service_role unique (service_id, environment);
