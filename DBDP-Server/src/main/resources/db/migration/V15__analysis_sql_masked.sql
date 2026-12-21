-- #69: 대시보드·ERD의 참조(sqlRef)로 만든 분석은 응답에서 SQL 상수를 가린다. 저장은 원문 그대로다.
alter table analysis_request add column sql_masked boolean not null default false;
comment on column analysis_request.sql_masked is 'sqlRef로 만든 분석. 상세·실행계획·보고서 응답에서 상수를 가린다';
