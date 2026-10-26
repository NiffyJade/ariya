-- The scheduled tick records when it last ran, so we can tell whether the scheduler
-- (an n8n workflow on a free host, plus a daily Vercel cron) is actually alive.
create table public.system_heartbeat (
  name text primary key,
  last_at timestamptz not null default now(),
  detail jsonb not null default '{}'::jsonb
);
alter table public.system_heartbeat enable row level security; -- no policies: service role only
