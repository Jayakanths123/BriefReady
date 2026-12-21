alter table agent_runs add column if not exists engine text not null default 'ai';
alter table agent_runs add column if not exists provider text;
alter table agent_runs add column if not exists model text;
alter table agent_runs add column if not exists root_cause jsonb;
