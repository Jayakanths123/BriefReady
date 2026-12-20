create table if not exists requests(
  id text primary key,
  title text not null,
  current_version integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists sources(
  id bigint generated always as identity primary key,
  request_id text not null references requests(id) on delete cascade,
  label text not null,
  kind text not null check (kind in ('request','reply')),
  text text not null,
  created_at timestamptz not null default now(),
  unique (request_id, label)
);

create table if not exists items(
  id bigint generated always as identity primary key,
  request_id text not null references requests(id) on delete cascade,
  ref text not null,
  revision integer not null default 1,
  statement text not null,
  category text not null check (category in ('functional','design','schedule','commercial','technical','content','acceptance','integration','other')),
  status text not null check (status in ('Confirmed','Unclear','Missing','Excluded')),
  source_label text,
  quote text,
  start_offset integer,
  end_offset integer,
  evidence_type text not null check (evidence_type in ('quote','absence')),
  rationale text not null,
  flags jsonb not null default '[]'::jsonb,
  related jsonb not null default '[]'::jsonb,
  risk jsonb,
  review_state text not null default 'pending' check (review_state in ('pending','edited','approved','rejected')),
  created_by text not null,
  created_at timestamptz not null default now(),
  unique (request_id, ref, revision),
  check (
    (evidence_type = 'quote' and quote is not null and start_offset is not null and end_offset is not null and source_label is not null)
    or (
      evidence_type = 'absence'
      and quote is null
      and status = 'Missing'
      and char_length(rationale) >= 15
    )
  )
);
create index if not exists items_request_ref_idx on items(request_id, ref, revision desc);

create table if not exists proposals(
  id bigint generated always as identity primary key,
  request_id text not null references requests(id) on delete cascade,
  kind text not null check (kind in ('change_item','add_item','conflict','repeat')),
  ref text,
  payload jsonb not null,
  source_label text not null,
  quote text not null,
  start_offset integer not null,
  end_offset integer not null,
  rationale text not null,
  base_version integer not null,
  state text not null default 'pending' check (state in ('pending','approved','edited','rejected')),
  created_by text not null,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists proposals_request_state_idx on proposals(request_id, state);

create table if not exists brief_versions(
  id bigint generated always as identity primary key,
  request_id text not null references requests(id) on delete cascade,
  version integer not null,
  markdown text not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  unique (request_id, version)
);

create table if not exists decisions(
  id bigint generated always as identity primary key,
  request_id text not null references requests(id) on delete cascade,
  target_type text not null check (target_type in ('item','proposal')),
  target_ref text not null,
  action text not null check (action in ('approve','edit','reject','acknowledge')),
  base_version integer not null,
  resulting_version integer,
  created_at timestamptz not null default now()
);

create table if not exists questions(
  id bigint generated always as identity primary key,
  request_id text not null references requests(id) on delete cascade,
  ref text not null,
  text text not null,
  rank integer not null,
  total integer not null,
  band text not null,
  run_id text not null,
  created_at timestamptz not null default now()
);
create index if not exists questions_request_idx on questions(request_id, rank);

create table if not exists agent_runs(
  id text primary key,
  request_id text not null references requests(id) on delete cascade,
  trigger text not null check (trigger in ('initial','reply','retry')),
  state text not null check (state in ('running','succeeded','partial','failed')),
  fallback_used boolean not null default false,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  error_code text,
  tool_calls integer not null default 0,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0
);
create unique index if not exists one_running_run_per_request on agent_runs(request_id) where state = 'running';

create table if not exists agent_steps(
  id bigint generated always as identity primary key,
  run_id text not null references agent_runs(id) on delete cascade,
  seq integer not null,
  agent text not null,
  kind text not null check (kind in ('model_call','tool_call','handoff','retry')),
  tool text,
  args_summary text,
  result_status text not null check (result_status in ('ok','error','rejected')),
  error_code text,
  duration_ms integer not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists agent_steps_run_idx on agent_steps(run_id, seq);

create or replace function forbid_update() returns trigger language plpgsql as $$
begin raise exception 'immutable_row: % cannot be updated', tg_table_name; end $$;

create or replace function items_frozen_fn() returns trigger language plpgsql as $$
begin
  if old.review_state <> 'pending' then raise exception 'item_frozen'; end if;
  return new;
end $$;

drop trigger if exists sources_immutable on sources;
create trigger sources_immutable before update on sources for each row execute function forbid_update();
drop trigger if exists versions_immutable on brief_versions;
create trigger versions_immutable before update on brief_versions for each row execute function forbid_update();
drop trigger if exists items_frozen on items;
create trigger items_frozen before update of review_state, quote, start_offset, end_offset, source_label on items for each row execute function items_frozen_fn();

alter table requests enable row level security;
alter table sources enable row level security;
alter table items enable row level security;
alter table proposals enable row level security;
alter table brief_versions enable row level security;
alter table decisions enable row level security;
alter table questions enable row level security;
alter table agent_runs enable row level security;
alter table agent_steps enable row level security;
