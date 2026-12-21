-- 대시보드 오류 카드 대체(#85 ②). DB 로그 없이 셀 수 있는 사건을 1분마다 누적값으로 남기고 24시간 증가분을 센다.
-- pg_stat_database의 deadlocks, sessions_fatal(오류로 끊김), sessions_killed(강제 종료), sessions_abandoned(클라이언트 끊김).
-- sessions_* 열은 PostgreSQL 14부터 있어 그 전 버전과 이전 행은 0이다.
alter table load_sample add column deadlocks bigint not null default 0;
alter table load_sample add column sessions_fatal bigint not null default 0;
alter table load_sample add column sessions_killed bigint not null default 0;
alter table load_sample add column sessions_abandoned bigint not null default 0;
