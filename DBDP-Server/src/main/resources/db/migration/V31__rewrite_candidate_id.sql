-- Rewrite 복수 후보(#160): 후보별 실측 실행계획과 승인 대상 후보
-- 실행계획은 (분석, 종류, 후보) 하나씩. 원본 계획은 '', 후보 계획은 후보 ID("1", "2", ...)
alter table analysis_plan add column candidate_id varchar(20) not null default '';
update analysis_plan set candidate_id = '1' where kind = 'CANDIDATE_MEASURED';
alter table analysis_plan drop constraint uq_analysis_plan;
alter table analysis_plan add constraint uq_analysis_plan unique (analysis_id, kind, candidate_id);

-- 승인 요청 때 고른 후보. 후보가 없는 보고서는 null
alter table analysis_report add column selected_candidate_id varchar(20);
alter table analysis_report add column selected_candidate_sql text;
