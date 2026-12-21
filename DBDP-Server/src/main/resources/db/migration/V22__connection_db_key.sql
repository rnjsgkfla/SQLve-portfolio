-- 같은 물리 DB를 가리키는 연결을 묶는 식별자(DB 식별자). Rewrite 승인 사례를 같은 DB에서만 다시 쓰는 기준이다.
-- 연결 UUID는 연결을 다시 등록하면 바뀌므로 사례 범위로 쓰지 않는다. 비면 그 연결만의 범위(연결 UUID)로 본다.
alter table db_connection add column db_key varchar(63);
alter table db_connection add constraint ck_db_connection_db_key
    check (db_key is null or db_key ~ '^[a-z0-9][a-z0-9._-]{0,62}$');
create index ix_db_connection_db_key on db_connection (db_key);
