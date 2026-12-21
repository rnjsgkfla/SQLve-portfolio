-- 분석 요청에 쿼리 작성 의도를 남긴다 (이슈 #39, AI query-check 연동)
-- AI 에이전트가 판단 근거로 쓴다. 비우면 null이고 AI에는 기본 문구를 보낸다.
alter table analysis_request
    add column intent text;
