-- 자동 감지 장애(#109). Prometheus 지표·대상 DB 세션 이상이 이어지면 백엔드가 장애를 열고 Monitoring을 바로 부른다.
-- 사용자 신고(source=USER)와 같은 테이블에 두고, 한 장애 = 같은 대상의 이상이 이어진 한 구간(episode)이다.
alter table incident add column source varchar(10) not null default 'USER';   -- USER · AUTO
alter table incident add column alert_json jsonb;          -- Monitoring에 보낸 경보(alert). 보고서 entry.alert에도 쓴다
alter table incident add column rules varchar(200);         -- 감지 규칙 이름(쉼표 구분, 예: LOCK_WAIT,CPU)
alter table incident add column detected_at timestamptz;    -- 처음 감지한 시각
alter table incident add column last_seen_at timestamptz;   -- 마지막으로 이상을 본 시각
alter table incident add column resolved_at timestamptz;    -- 회복 시각(null이면 진행 중)
alter table incident add column evidence_json jsonb;        -- 감지 순간 증거(지표 10분, 세션·락 사슬). SQL은 가린 문장만
alter table incident add column diagnosis_note varchar(200); -- 진단을 부르지 않은 이유(상한·진행 중 등)

-- SKIPPED: 장애는 열었지만 진단을 부르지 않음(상한·다른 진단 진행 중·에이전트 미설정)
alter table incident drop constraint ck_incident_status;
alter table incident add constraint ck_incident_status
    check (status in ('RUNNING', 'DONE', 'FAILED', 'CANCELLED', 'SKIPPED'));
alter table incident add constraint ck_incident_source check (source in ('USER', 'AUTO'));
create index ix_incident_auto_open on incident (target_id) where source = 'AUTO' and resolved_at is null;
