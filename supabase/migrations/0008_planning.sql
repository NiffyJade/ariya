-- Event planning: vendors (per workspace), budget (per event) and tasks (per event).
-- Budget and vendors are for owners/admins only. Tasks are visible to every member, and any member
-- can move a task along; only owners/admins create or delete them.

create table public.vendors (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  category text not null default 'Other' check (char_length(category) between 1 and 40),
  phone text not null default '' check (char_length(phone) <= 30),
  email text not null default '' check (char_length(email) <= 120),
  notes text not null default '' check (char_length(notes) <= 1000),
  created_at timestamptz not null default now()
);
create index vendors_org_idx on public.vendors (org_id, name);

alter table public.events
  add column budget_kobo bigint check (budget_kobo is null or (budget_kobo >= 0 and budget_kobo <= 100000000000));

create table public.budget_items (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  vendor_id uuid references public.vendors (id) on delete set null,
  name text not null check (char_length(name) between 1 and 100),
  category text not null default 'Other' check (char_length(category) between 1 and 40),
  estimated_kobo bigint not null default 0 check (estimated_kobo >= 0 and estimated_kobo <= 100000000000),
  actual_kobo bigint check (actual_kobo is null or (actual_kobo >= 0 and actual_kobo <= 100000000000)), -- agreed / final price
  notes text not null default '' check (char_length(notes) <= 1000),
  created_at timestamptz not null default now()
);
create index budget_items_event_idx on public.budget_items (event_id, created_at);

create table public.budget_payments (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.budget_items (id) on delete cascade,
  amount_kobo bigint not null check (amount_kobo > 0 and amount_kobo <= 100000000000),
  paid_on date not null default current_date,
  note text not null default '' check (char_length(note) <= 200),
  created_at timestamptz not null default now()
);
create index budget_payments_item_idx on public.budget_payments (item_id, paid_on);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  vendor_id uuid references public.vendors (id) on delete set null,
  title text not null check (char_length(title) between 1 and 160),
  notes text not null default '' check (char_length(notes) <= 1000),
  due_on date,
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  assignee text not null default '' check (char_length(assignee) <= 60),
  completed_at timestamptz,
  created_at timestamptz not null default now()
);
create index tasks_event_idx on public.tasks (event_id, status, due_on);

-- completed_at is the database's job, so it can't drift from status
create function public.ariya_task_completed()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.status = 'done' then
    if tg_op = 'INSERT' or old.status is distinct from 'done' then
      new.completed_at := now();
    else
      new.completed_at := old.completed_at;
    end if;
  else
    new.completed_at := null;
  end if;
  return new;
end;
$$;
create trigger tasks_completed before insert or update of status on public.tasks
  for each row execute function public.ariya_task_completed();

alter table public.vendors enable row level security;
alter table public.budget_items enable row level security;
alter table public.budget_payments enable row level security;
alter table public.tasks enable row level security;

create policy "admins manage vendors" on public.vendors
  for all to authenticated
  using (public.is_org_member(org_id, array['owner', 'admin']::public.member_role[]))
  with check (public.is_org_member(org_id, array['owner', 'admin']::public.member_role[]));

-- A vendor can only be attached to an event of the same workspace
create function public.vendor_fits_event(p_vendor uuid, p_event uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_vendor is null or exists (
    select 1 from public.vendors v join public.events e on e.org_id = v.org_id
     where v.id = p_vendor and e.id = p_event
  );
$$;

create policy "admins manage budget items" on public.budget_items
  for all to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])))
  with check (
    exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[]))
    and public.vendor_fits_event(vendor_id, event_id)
  );

create policy "admins manage budget payments" on public.budget_payments
  for all to authenticated
  using (exists (select 1 from public.budget_items i join public.events e on e.id = i.event_id where i.id = item_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])))
  with check (exists (select 1 from public.budget_items i join public.events e on e.id = i.event_id where i.id = item_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])));

create policy "members read tasks" on public.tasks
  for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id)));
create policy "admins create tasks" on public.tasks
  for insert to authenticated
  with check (
    exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[]))
    and public.vendor_fits_event(vendor_id, event_id)
  );
create policy "members update tasks" on public.tasks
  for update to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id)))
  with check (
    exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id))
    and public.vendor_fits_event(vendor_id, event_id)
  );
create policy "admins delete tasks" on public.tasks
  for delete to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])));

revoke execute on function public.vendor_fits_event(uuid, uuid) from public, anon;
grant execute on function public.vendor_fits_event(uuid, uuid) to authenticated, service_role;
