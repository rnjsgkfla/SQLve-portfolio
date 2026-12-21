-- 직원별로 서비스 목록에서 뺀 서비스(#206). 서비스·연결·수집 데이터는 그대로 두고 그 직원의 목록에서만 숨긴다.
create table service_hidden (
    employee_no varchar(20) not null,
    service_id  uuid        not null references db_service (id) on delete cascade,
    hidden_at   timestamptz not null default now(),
    primary key (employee_no, service_id)
);
