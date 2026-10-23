-- Ariya: core schema (Phase 1)
-- Money is stored in kobo (bigint). Times are timestamptz; display in Africa/Lagos.
-- Writes to registrations/tickets/payments go through SECURITY DEFINER functions
-- callable only by the service role, so capacity and payment rules can't be bypassed
-- from the browser.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.member_role as enum ('owner', 'admin', 'staff');
create type public.event_kind as enum ('wedding', 'birthday', 'conference', 'workshop', 'church', 'hangout', 'other');
create type public.event_status as enum ('draft', 'published', 'cancelled');
create type public.fee_mode as enum ('absorb', 'pass');
create type public.question_kind as enum ('text', 'select', 'checkbox');
create type public.registration_status as enum ('pending', 'confirmed', 'cancelled');
create type public.payment_status as enum ('initiated', 'successful', 'failed');
create type public.outbox_status as enum ('pending', 'sent', 'failed');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  owner_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.organization_members (
  org_id uuid not null references public.organizations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'staff',
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text not null check (char_length(title) between 3 and 120),
  description text not null default '',
  kind public.event_kind not null default 'other',
  venue_name text not null default '',
  venue_address text not null default '',
  city text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz,
  capacity integer check (capacity is null or capacity > 0),
  fee_mode public.fee_mode not null default 'pass',
  status public.event_status not null default 'draft',
  created_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index events_org_idx on public.events (org_id, starts_at desc);

create table public.ticket_types (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  name text not null,
  price_kobo bigint not null default 0 check (price_kobo >= 0),
  quantity integer check (quantity is null or quantity > 0),
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create index ticket_types_event_idx on public.ticket_types (event_id, sort);

create table public.questions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  label text not null,
  kind public.question_kind not null default 'text',
  options jsonb not null default '[]'::jsonb,
  required boolean not null default false,
  sort integer not null default 0
);
create index questions_event_idx on public.questions (event_id, sort);

create table public.registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  ticket_type_id uuid not null references public.ticket_types (id),
  full_name text not null,
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email text,
  answers jsonb not null default '{}'::jsonb,
  status public.registration_status not null default 'pending',
  amount_kobo bigint not null default 0,
  fee_kobo bigint not null default 0,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);
create index registrations_event_idx on public.registrations (event_id, created_at desc);
create index registrations_phone_idx on public.registrations (event_id, phone);

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null unique references public.registrations (id) on delete cascade,
  event_id uuid not null references public.events (id) on delete cascade,
  code text not null unique,
  token text not null unique,
  checked_in_at timestamptz,
  checked_in_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);
create index tickets_event_idx on public.tickets (event_id);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.registrations (id) on delete cascade,
  provider text not null default 'flutterwave',
  tx_ref text not null unique,
  provider_tx_id text,
  amount_kobo bigint not null,
  status public.payment_status not null default 'initiated',
  raw jsonb,
  created_at timestamptz not null default now(),
  verified_at timestamptz
);

-- Events for n8n. Rows are written by triggers/functions and delivered by the app.
create table public.automation_outbox (
  id bigint generated always as identity primary key,
  event_type text not null,
  payload jsonb not null,
  status public.outbox_status not null default 'pending',
  attempts integer not null default 0,
  last_error text,
  next_attempt_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index automation_outbox_pending_idx on public.automation_outbox (next_attempt_at) where status = 'pending';

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function public.is_org_member(p_org uuid, p_roles public.member_role[] default null)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.organization_members m
    where m.org_id = p_org
      and m.user_id = auth.uid()
      and (p_roles is null or m.role = any (p_roles))
  );
$$;

-- Short, unambiguous ticket code (no 0/O/1/I), e.g. ARY-7K3P9Q
create function public.new_ticket_code()
returns text
language plpgsql volatile set search_path = ''
as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  bytes bytea := extensions.gen_random_bytes(6);
  result text := 'ARY-';
begin
  for i in 0..5 loop
    result := result || substr(alphabet, (get_byte(bytes, i) % 32) + 1, 1);
  end loop;
  return result;
end;
$$;

-- New user -> personal workspace
create function public.ariya_handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
  v_name text := coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), split_part(new.email, '@', 1));
begin
  insert into public.organizations (name, owner_id) values (v_name || '''s events', new.id) returning id into v_org;
  insert into public.organization_members (org_id, user_id, role) values (v_org, new.id, 'owner');
  return new;
end;
$$;

create trigger ariya_on_auth_user_created
  after insert on auth.users
  for each row execute function public.ariya_handle_new_user();

-- Accounts that predate Ariya (e.g. users of another app in a shared project) have no
-- workspace. Called on first dashboard visit; a no-op when one already exists.
create function public.ensure_workspace()
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user auth.users;
  v_org uuid;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN';
  end if;
  select org_id into v_org from public.organization_members where user_id = auth.uid() order by created_at limit 1;
  if v_org is not null then
    return v_org;
  end if;
  select * into v_user from auth.users where id = auth.uid();
  insert into public.organizations (name, owner_id)
  values (coalesce(nullif(v_user.raw_user_meta_data ->> 'full_name', ''), split_part(v_user.email, '@', 1)) || '''s events', v_user.id)
  returning id into v_org;
  insert into public.organization_members (org_id, user_id, role) values (v_org, v_user.id, 'owner');
  return v_org;
end;
$$;

-- Builds the payload n8n receives for a confirmed registration
create function public.registration_payload(p_registration uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'registration_id', r.id,
    'guest', jsonb_build_object('name', r.full_name, 'phone', r.phone, 'email', r.email),
    'answers', r.answers,
    'ticket', jsonb_build_object('code', t.code, 'token', t.token, 'type', tt.name, 'amount_kobo', r.amount_kobo),
    'event', jsonb_build_object(
      'id', e.id, 'slug', e.slug, 'title', e.title, 'kind', e.kind,
      'starts_at', e.starts_at, 'venue_name', e.venue_name, 'venue_address', e.venue_address, 'city', e.city
    ),
    'organizer', jsonb_build_object('org_id', o.id, 'name', o.name, 'email', u.email)
  )
  from public.registrations r
  join public.tickets t on t.registration_id = r.id
  join public.ticket_types tt on tt.id = r.ticket_type_id
  join public.events e on e.id = r.event_id
  join public.organizations o on o.id = e.org_id
  join auth.users u on u.id = o.owner_id
  where r.id = p_registration;
$$;

-- Seats taken = confirmed + pending payments younger than 30 minutes (checkout hold)
create function public.seats_taken(p_event uuid, p_ticket_type uuid default null)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::int from public.registrations r
  where r.event_id = p_event
    and (p_ticket_type is null or r.ticket_type_id = p_ticket_type)
    and (r.status = 'confirmed' or (r.status = 'pending' and r.created_at > now() - interval '30 minutes'));
$$;

-- ---------------------------------------------------------------------------
-- Registration flow (service role only)
-- ---------------------------------------------------------------------------

-- Issues the ticket, confirms the registration and queues the n8n event. Idempotent.
create function public.confirm_registration(p_registration uuid)
returns public.tickets
language plpgsql security definer set search_path = ''
as $$
declare
  v_ticket public.tickets;
  v_event uuid;
begin
  select * into v_ticket from public.tickets where registration_id = p_registration;
  if found then
    return v_ticket;
  end if;

  update public.registrations
     set status = 'confirmed', confirmed_at = now()
   where id = p_registration and status <> 'cancelled'
  returning event_id into v_event;
  if v_event is null then
    raise exception 'registration % not found or cancelled', p_registration;
  end if;

  insert into public.tickets (registration_id, event_id, code, token)
  values (p_registration, v_event, public.new_ticket_code(), encode(extensions.gen_random_bytes(18), 'hex'))
  returning * into v_ticket;

  insert into public.automation_outbox (event_type, payload)
  values ('registration.confirmed', public.registration_payload(p_registration));

  return v_ticket;
end;
$$;

-- Creates a registration with capacity checks. Free tickets are confirmed immediately.
create function public.create_registration(
  p_event uuid,
  p_ticket_type uuid,
  p_full_name text,
  p_phone text,
  p_email text,
  p_answers jsonb,
  p_amount_kobo bigint,
  p_fee_kobo bigint
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_event public.events;
  v_type public.ticket_types;
  v_reg uuid;
  v_ticket public.tickets;
  v_existing uuid;
begin
  -- Lock the event row so concurrent registrations serialize on capacity
  select * into v_event from public.events where id = p_event for update;
  if not found or v_event.status <> 'published' then
    raise exception 'EVENT_UNAVAILABLE';
  end if;

  select * into v_type from public.ticket_types where id = p_ticket_type and event_id = p_event;
  if not found then
    raise exception 'TICKET_TYPE_INVALID';
  end if;

  -- One free RSVP per phone number per event; return the existing ticket instead of duplicating
  if v_type.price_kobo = 0 then
    select r.id into v_existing from public.registrations r
     where r.event_id = p_event and r.phone = p_phone and r.status = 'confirmed'
     limit 1;
    if v_existing is not null then
      select * into v_ticket from public.tickets where registration_id = v_existing;
      return jsonb_build_object('registration_id', v_existing, 'status', 'confirmed', 'ticket_token', v_ticket.token, 'duplicate', true);
    end if;
  end if;

  if v_event.capacity is not null and public.seats_taken(p_event) >= v_event.capacity then
    raise exception 'SOLD_OUT';
  end if;
  if v_type.quantity is not null and public.seats_taken(p_event, p_ticket_type) >= v_type.quantity then
    raise exception 'SOLD_OUT';
  end if;

  insert into public.registrations (event_id, ticket_type_id, full_name, phone, email, answers, amount_kobo, fee_kobo)
  values (p_event, p_ticket_type, p_full_name, p_phone, nullif(p_email, ''), coalesce(p_answers, '{}'::jsonb), p_amount_kobo, p_fee_kobo)
  returning id into v_reg;

  if v_type.price_kobo = 0 then
    v_ticket := public.confirm_registration(v_reg);
    return jsonb_build_object('registration_id', v_reg, 'status', 'confirmed', 'ticket_token', v_ticket.token, 'duplicate', false);
  end if;

  return jsonb_build_object('registration_id', v_reg, 'status', 'pending');
end;
$$;

-- Records a verified payment and confirms the registration. Idempotent on tx_ref.
create function public.record_successful_payment(
  p_tx_ref text,
  p_provider_tx_id text,
  p_amount_kobo bigint,
  p_raw jsonb
)
returns public.tickets
language plpgsql security definer set search_path = ''
as $$
declare
  v_payment public.payments;
begin
  select * into v_payment from public.payments where tx_ref = p_tx_ref for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND';
  end if;
  if p_amount_kobo < v_payment.amount_kobo then
    raise exception 'AMOUNT_MISMATCH';
  end if;

  if v_payment.status <> 'successful' then
    update public.payments
       set status = 'successful', provider_tx_id = p_provider_tx_id, raw = p_raw, verified_at = now()
     where id = v_payment.id;
  end if;

  return public.confirm_registration(v_payment.registration_id);
end;
$$;

-- Check-in by QR token or short code. Returns the guest so staff can confirm identity.
create function public.check_in(p_event uuid, p_lookup text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ticket public.tickets;
  v_reg public.registrations;
  v_org uuid;
  v_already boolean;
begin
  select org_id into v_org from public.events where id = p_event;
  if v_org is null or not public.is_org_member(v_org) then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_ticket from public.tickets
   where event_id = p_event and (token = p_lookup or code = upper(p_lookup))
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;

  v_already := v_ticket.checked_in_at is not null;
  if not v_already then
    update public.tickets set checked_in_at = now(), checked_in_by = auth.uid() where id = v_ticket.id
    returning * into v_ticket;
  end if;

  select * into v_reg from public.registrations where id = v_ticket.registration_id;
  return jsonb_build_object(
    'ok', true,
    'already_checked_in', v_already,
    'checked_in_at', v_ticket.checked_in_at,
    'code', v_ticket.code,
    'guest', jsonb_build_object('name', v_reg.full_name, 'phone', v_reg.phone),
    'answers', v_reg.answers
  );
end;
$$;

-- Queue event.published for n8n when an event goes live
create function public.ariya_on_event_published()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
    insert into public.automation_outbox (event_type, payload)
    select 'event.published', jsonb_build_object(
      'event', jsonb_build_object('id', new.id, 'slug', new.slug, 'title', new.title, 'kind', new.kind,
                                  'starts_at', new.starts_at, 'city', new.city),
      'organizer', jsonb_build_object('org_id', o.id, 'name', o.name, 'email', u.email)
    )
    from public.organizations o join auth.users u on u.id = o.owner_id
    where o.id = new.org_id;
  end if;
  return new;
end;
$$;

create trigger events_published
  after insert or update of status on public.events
  for each row execute function public.ariya_on_event_published();

-- Leases due outbox rows to one sender. Each claim pushes next_attempt_at out with
-- exponential backoff, so a crashed sender's rows are retried later, not lost.
create function public.claim_outbox(p_limit integer default 20)
returns setof public.automation_outbox
language plpgsql security definer set search_path = ''
as $$
begin
  return query
  update public.automation_outbox o
     set attempts = o.attempts + 1,
         next_attempt_at = now() + least(interval '1 minute' * power(2, o.attempts), interval '6 hours'),
         status = case when o.attempts + 1 > 8 then 'failed'::public.outbox_status else o.status end
   where o.id in (
     select id from public.automation_outbox
      where status = 'pending' and next_attempt_at <= now()
      order by next_attempt_at
      limit p_limit
      for update skip locked
   )
  returning o.*;
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges: flows are server-only; check_in is for signed-in staff
-- ---------------------------------------------------------------------------
revoke execute on function public.create_registration(uuid, uuid, text, text, text, jsonb, bigint, bigint) from public, anon, authenticated;
revoke execute on function public.record_successful_payment(text, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.confirm_registration(uuid) from public, anon, authenticated;
revoke execute on function public.registration_payload(uuid) from public, anon, authenticated;
revoke execute on function public.seats_taken(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.new_ticket_code() from public, anon, authenticated;
revoke execute on function public.claim_outbox(integer) from public, anon, authenticated;
grant execute on function
  public.create_registration(uuid, uuid, text, text, text, jsonb, bigint, bigint),
  public.record_successful_payment(text, text, bigint, jsonb),
  public.confirm_registration(uuid),
  public.registration_payload(uuid),
  public.seats_taken(uuid, uuid),
  public.new_ticket_code(),
  public.claim_outbox(integer)
to service_role;
revoke execute on function public.ensure_workspace() from public, anon;
grant execute on function public.ensure_workspace() to authenticated;
revoke execute on function public.check_in(uuid, text) from public, anon;
grant execute on function public.check_in(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.events enable row level security;
alter table public.ticket_types enable row level security;
alter table public.questions enable row level security;
alter table public.registrations enable row level security;
alter table public.tickets enable row level security;
alter table public.payments enable row level security;
alter table public.automation_outbox enable row level security;

create policy "members read org" on public.organizations
  for select to authenticated using (public.is_org_member(id));
create policy "owners update org" on public.organizations
  for update to authenticated using (public.is_org_member(id, array['owner']::public.member_role[]));

create policy "members read memberships" on public.organization_members
  for select to authenticated using (public.is_org_member(org_id));

create policy "public reads published events" on public.events
  for select to anon, authenticated using (status = 'published');
create policy "members read events" on public.events
  for select to authenticated using (public.is_org_member(org_id));
create policy "admins write events" on public.events
  for all to authenticated
  using (public.is_org_member(org_id, array['owner', 'admin']::public.member_role[]))
  with check (public.is_org_member(org_id, array['owner', 'admin']::public.member_role[]));

create policy "public reads ticket types" on public.ticket_types
  for select to anon, authenticated
  using (exists (select 1 from public.events e where e.id = event_id and (e.status = 'published' or public.is_org_member(e.org_id))));
create policy "admins write ticket types" on public.ticket_types
  for all to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])))
  with check (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])));

create policy "public reads questions" on public.questions
  for select to anon, authenticated
  using (exists (select 1 from public.events e where e.id = event_id and (e.status = 'published' or public.is_org_member(e.org_id))));
create policy "admins write questions" on public.questions
  for all to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])))
  with check (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])));

create policy "members read registrations" on public.registrations
  for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id)));

create policy "members read tickets" on public.tickets
  for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id)));

create policy "members read payments" on public.payments
  for select to authenticated
  using (exists (
    select 1 from public.registrations r join public.events e on e.id = r.event_id
    where r.id = registration_id and public.is_org_member(e.org_id)
  ));

-- automation_outbox: no policies; service role only.
