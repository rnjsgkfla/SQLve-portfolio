-- 사용자가 등록한 대상 DB 접속 정보 (MVP 1-B, B3)
-- 비밀번호는 서비스 마스터 키로 AES-256-GCM 암호화해 저장한다. 평문은 어디에도 남기지 않는다.
create table db_connection (
    id              uuid         primary key,
    name            varchar(50)  not null,
    host            varchar(255) not null,
    port            int          not null,
    database_name   varchar(63)  not null,
    username        varchar(63)  not null,
    password_cipher text         not null,        -- v1:base64(IV + 암호문)
    ssl_mode        varchar(20)  not null,        -- DISABLE / PREFER / REQUIRE / VERIFY_FULL
    description     varchar(200),
    status          varchar(10)  not null,        -- UNKNOWN / OK / FAILED (마지막 접속 테스트 결과)
    server_version  varchar(100),
    last_tested_at  timestamptz,
    created_at      timestamptz  not null,
    updated_at      timestamptz  not null,
    constraint uq_db_connection_name unique (name),
    constraint ck_db_connection_port check (port between 1 and 65535),
    constraint ck_db_connection_ssl_mode check (ssl_mode in ('DISABLE', 'PREFER', 'REQUIRE', 'VERIFY_FULL')),
    constraint ck_db_connection_status check (status in ('UNKNOWN', 'OK', 'FAILED'))
);
