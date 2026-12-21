-- 분석을 요청한 직원 사번. 서비스 선택 화면의 '최근 사용'에 쓴다. 이전 분석은 null
alter table analysis_request add column requested_by varchar(20);
create index ix_analysis_request_requested_by on analysis_request (requested_by, connection_id, created_at desc);
