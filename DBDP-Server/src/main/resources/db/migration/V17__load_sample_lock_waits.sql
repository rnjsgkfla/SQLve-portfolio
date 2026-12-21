-- 대시보드 원인 판정의 '락 대기'(#77). 1분 수집 시점에 락을 기다리던 세션 수와 그중 가장 오래 기다린 시간(초).
-- 누적값이 아니라 그 순간의 값이다. 끝난 문장만 세는 pg_stat_statements로는 락이 풀린 뒤에야 응답시간이 튀어서,
-- 그때 원인을 판정하려면 직전에 기다리던 세션이 있었는지 남겨 둬야 한다. 이전 행은 0이다.
alter table load_sample add column lock_waiters int not null default 0;
alter table load_sample add column lock_wait_seconds double precision not null default 0;
