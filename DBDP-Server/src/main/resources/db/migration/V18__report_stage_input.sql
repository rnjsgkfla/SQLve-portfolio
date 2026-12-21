-- Keep diagnosis -> optional Rewrite -> report input even when the report server is down.
create table report_stage_input (
    id uuid primary key,
    owner_type varchar(20) not null check (owner_type in ('analysis', 'incident')),
    revision bigint not null default 0,
    packet_json jsonb not null
);
