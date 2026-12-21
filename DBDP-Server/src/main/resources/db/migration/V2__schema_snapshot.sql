-- 대상 DB 스키마·통계 스냅샷 (MVP 1-B, B2)
-- 수집할 때마다 새 버전을 쌓는다. 접속 정보 등록(B3) 후 connection_id를 추가해 연결별 버전으로 바꾼다.
create table schema_snapshot (
    id             bigserial primary key,
    version        int          not null,
    server_version varchar(100) not null,         -- 대상 DB 버전(show server_version)
    table_count    int          not null,
    snapshot_json  jsonb        not null,         -- SchemaCatalog 전체
    collected_at   timestamptz  not null,
    constraint uq_schema_snapshot_version unique (version)
);
