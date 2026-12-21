-- 대시보드 원인 판정의 '대량 읽기'(#77): 캐시에서 읽은 블록도 쿼리별로 남긴다. 순차 스캔은 데이터가 캐시에 있으면
-- 디스크 읽기(blks_read)는 그대로이고 캐시 적중(blks_hit)만 크게 는다. 이전 행은 0이다.
alter table query_sample add column blks_hit bigint not null default 0;
