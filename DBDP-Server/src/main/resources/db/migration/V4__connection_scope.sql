-- 등록한 연결별로 스키마 스냅샷과 분석을 구분한다 (MVP 1-B, B3-3)
-- connection_id가 null이면 설정 파일의 기본 대상 DB.

-- 스냅샷은 연결에 딸린 데이터라 연결을 지우면 함께 지운다. 버전은 연결마다 1부터.
alter table schema_snapshot
    add column connection_id uuid references db_connection (id) on delete cascade;
alter table schema_snapshot drop constraint uq_schema_snapshot_version;
alter table schema_snapshot
    add constraint uq_schema_snapshot_version unique nulls not distinct (connection_id, version);

-- 분석 이력은 연결을 지워도 남긴다(connection_id만 비움).
alter table analysis_request
    add column connection_id uuid references db_connection (id) on delete set null;
create index ix_analysis_request_connection on analysis_request (connection_id);
