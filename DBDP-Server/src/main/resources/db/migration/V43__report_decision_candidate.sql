-- DBA가 보고서의 여러 개선 후보 중 하나를 골라 승인한다(#260). 어떤 후보를 승인했는지 결정 이력에 남긴다.
-- APPROVE에만 채우고, 그 밖의 결정과 이 기능 전 이력은 null이다.
alter table report_decision add column candidate_id varchar(20);
