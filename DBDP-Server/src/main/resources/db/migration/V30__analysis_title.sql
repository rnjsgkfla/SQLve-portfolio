-- 분석 SQL 창에서 사용자가 입력한 보고서 제목(#163, 선택). 보고서로 내보낼 때 제목을 비우면 이 값을 쓴다
alter table analysis_request add column title varchar(200);
