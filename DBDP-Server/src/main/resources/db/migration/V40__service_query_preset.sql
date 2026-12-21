create table service_query_preset (
    fingerprint varchar(32)  primary key,   -- SqlFingerprint
    folder      varchar(50)  not null,
    name        varchar(100) not null,
    sql         text         not null,
    database_name varchar(63) not null      -- 이 이름의 DB에 연결된 서비스에 넣는다
);
