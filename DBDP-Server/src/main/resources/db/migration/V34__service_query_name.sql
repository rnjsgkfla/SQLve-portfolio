-- 서비스 쿼리 이름(#196). 백엔드가 SQL 모양으로 JPA식 이름(findOrdersByCustomerId)을 붙인다.
-- 같은 문장은 지문(query_statement.fingerprint)으로 묶어 서비스 안에서 이름 하나. queryid는 테이블 재생성·PG 버전 변경 때
-- 바뀌고 DB 계정마다 행이 나뉘어 키로 쓰지 않는다. 문장 목록이 보관 기간으로 지워져도 이름은 남겨 다시 나타나면 같은 이름을 쓴다.
create table service_query_name (
    service_id  uuid         not null references db_service (id) on delete cascade,
    fingerprint varchar(32)  not null,
    name        varchar(100) not null,
    created_at  timestamptz  not null default now(),
    primary key (service_id, fingerprint),
    constraint uq_service_query_name unique (service_id, name)
);

-- 에이전트가 붙이던 이름(#163, V29)은 백엔드 이름으로 대체한다
drop table query_name;
