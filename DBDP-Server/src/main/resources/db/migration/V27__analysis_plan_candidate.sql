-- Rewrite 후보 SQL 실측 실행계획(#150)
alter table analysis_plan drop constraint ck_analysis_plan_kind;
alter table analysis_plan add constraint ck_analysis_plan_kind
    check (kind in ('ESTIMATED', 'MEASURED', 'CANDIDATE_MEASURED'));
alter table analysis_plan alter column kind type varchar(20);
