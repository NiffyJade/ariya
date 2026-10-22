-- Ariya Phase 2: reminders, payment nudges, messaging credits + blasts, payouts.

-- ---------------------------------------------------------------------------
-- Reminders and payment nudges
-- ---------------------------------------------------------------------------
create table public.reminder_runs (
  event_id uuid not null references public.events (id) on delete cascade,
  kind text not null check (kind in ('7d', '1d', '2h')),
  recipients integer not null default 0,
  ran_at timestamptz not null default now(),
  primary key (event_id, kind)
);

alter table public.registrations
  add column nudged_at timestamptz,
  add column resume_token text unique default encode(extensions.gen_random_bytes(18), 'hex');

-- Queues one event.reminder per confirmed guest for every reminder window that is
-- currently open. Each (event, window) runs once; windows are wide enough that an
-- hourly cron never misses one.
create or replace function public.queue_due_reminders()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  w record;
  v_queued integer := 0;
  v_count integer;
begin
  for w in
    select e.id as event_id, k.kind
      from public.events e
      cross join (values ('7d', interval '7 days', interval '1 day'),
                         ('1d', interval '24 hours', interval '6 hours'),
                         ('2h', interval '2 hours', interval '90 minutes')) as k (kind, lead, span)
     where e.status = 'published'
       and now() >= e.starts_at - k.lead
       and now() < e.starts_at - k.lead + k.span
       and not exists (select 1 from public.reminder_runs rr where rr.event_id = e.id and rr.kind = k.kind)
  loop
    insert into public.reminder_runs (event_id, kind) values (w.event_id, w.kind)
    on conflict do nothing;
    if not found then
      continue; -- another runner got it
    end if;

    insert into public.automation_outbox (event_type, payload)
    select 'event.reminder', public.registration_payload(r.id) || jsonb_build_object('reminder', w.kind)
      from public.registrations r
     where r.event_id = w.event_id
       and r.status = 'confirmed'
       -- someone who registered in the last 2 hours just got their ticket
       and r.confirmed_at < now() - interval '2 hours';
    get diagnostics v_count = row_count;

    update public.reminder_runs set recipients = v_count where event_id = w.event_id and kind = w.kind;
    v_queued := v_queued + v_count;
  end loop;
  return v_queued;
end;
$$;

-- One nudge per abandoned checkout, 1–24h old, for upcoming events, unless the
-- guest has since got a ticket another way.
create or replace function public.queue_payment_nudges()
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
  v_queued integer := 0;
begin
  for r in
    select reg.id, reg.full_name, reg.phone, reg.email, reg.amount_kobo, reg.resume_token,
           tt.name as ticket_name, e.id as event_id, e.slug, e.title, e.starts_at, o.name as org_name
      from public.registrations reg
      join public.events e on e.id = reg.event_id
      join public.ticket_types tt on tt.id = reg.ticket_type_id
      join public.organizations o on o.id = e.org_id
     where reg.status = 'pending'
       and reg.nudged_at is null
       and reg.created_at < now() - interval '1 hour'
       and reg.created_at > now() - interval '24 hours'
       and e.status = 'published'
       and e.starts_at > now()
       and not exists (
         select 1 from public.registrations done
          where done.event_id = reg.event_id and done.phone = reg.phone and done.status = 'confirmed'
       )
     for update of reg skip locked
  loop
    update public.registrations set nudged_at = now() where id = r.id;
    insert into public.automation_outbox (event_type, payload)
    values ('payment.abandoned', jsonb_build_object(
      'registration_id', r.id,
      'resume_token', r.resume_token,
      'guest', jsonb_build_object('name', r.full_name, 'phone', r.phone, 'email', r.email),
      'ticket', jsonb_build_object('type', r.ticket_name, 'amount_kobo', r.amount_kobo),
      'event', jsonb_build_object('id', r.event_id, 'slug', r.slug, 'title', r.title, 'starts_at', r.starts_at),
      'organizer', jsonb_build_object('name', r.org_name)
    ));
    v_queued := v_queued + 1;
  end loop;
  return v_queued;
end;
$$;

-- ---------------------------------------------------------------------------
-- Credits and payments for credits
-- ---------------------------------------------------------------------------
create table public.credit_ledger (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations (id) on delete cascade,
  delta integer not null check (delta <> 0),
  reason text not null check (reason in ('topup', 'blast', 'refund', 'grant')),
  ref text,
  created_at timestamptz not null default now()
);
create index credit_ledger_org_idx on public.credit_ledger (org_id, created_at desc);
create unique index credit_ledger_topup_ref_idx on public.credit_ledger (ref) where reason = 'topup';

alter table public.payments
  alter column registration_id drop not null,
  add column org_id uuid references public.organizations (id) on delete cascade,
  add column purpose text not null default 'ticket' check (purpose in ('ticket', 'credits')),
  add column credits integer,
  add constraint payments_purpose_fields check (
    (purpose = 'ticket' and registration_id is not null)
    or (purpose = 'credits' and org_id is not null and credits > 0)
  );

create or replace function public.credit_balance(p_org uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(delta), 0)::int from public.credit_ledger where org_id = p_org;
$$;

-- Idempotent on tx_ref, like ticket payments. Returns the new balance.
create or replace function public.record_credit_topup(
  p_tx_ref text,
  p_provider_tx_id text,
  p_amount_kobo bigint,
  p_raw jsonb
)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_payment public.payments;
begin
  select * into v_payment from public.payments where tx_ref = p_tx_ref and purpose = 'credits' for update;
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
    insert into public.credit_ledger (org_id, delta, reason, ref)
    values (v_payment.org_id, v_payment.credits, 'topup', p_tx_ref)
    on conflict do nothing;
  end if;
  return public.credit_balance(v_payment.org_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Blasts
-- ---------------------------------------------------------------------------
create table public.blasts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  event_id uuid not null references public.events (id) on delete cascade,
  channel text not null check (channel in ('sms', 'email')),
  subject text,
  body text not null,
  segment jsonb not null default '{}'::jsonb,
  recipients integer not null,
  cost integer not null,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);
create index blasts_event_idx on public.blasts (event_id, created_at desc);

-- Credits per message. SMS segments: 160 GSM chars (153 when split) or 70 unicode
-- chars (67 when split); Yoruba/Igbo/Hausa diacritics force unicode.
create or replace function public.blast_unit_cost(p_channel text, p_body text)
returns integer
language plpgsql immutable set search_path = ''
as $$
declare
  v_len integer := char_length(p_body);
  v_unicode boolean := p_body ~ '[^\x0A\x0D\x20-\x7E]';
  v_segments integer;
begin
  if p_channel = 'email' then
    return 1;
  end if;
  if v_unicode then
    v_segments := case when v_len <= 70 then 1 else ceil(v_len / 67.0)::int end;
  else
    v_segments := case when v_len <= 160 then 1 else ceil(v_len / 153.0)::int end;
  end if;
  return 5 * v_segments;
end;
$$;

-- Segment: {"status": "confirmed"|"checked_in"|"not_checked_in"|"pending",
--           "ticket_type_id": uuid?, "answer": {"label": text, "value": text}?}
create or replace function public.blast_recipients(p_event uuid, p_channel text, p_segment jsonb)
returns table (registration_id uuid, full_name text, phone text, email text)
language sql stable security definer set search_path = ''
as $$
  select distinct on (case when p_channel = 'sms' then r.phone else lower(r.email) end)
         r.id, r.full_name, r.phone, r.email
    from public.registrations r
    left join public.tickets t on t.registration_id = r.id
   where r.event_id = p_event
     and case coalesce(p_segment ->> 'status', 'confirmed')
           when 'confirmed' then r.status = 'confirmed'
           when 'checked_in' then r.status = 'confirmed' and t.checked_in_at is not null
           when 'not_checked_in' then r.status = 'confirmed' and t.checked_in_at is null
           when 'pending' then r.status = 'pending'
           else false
         end
     and (p_segment ->> 'ticket_type_id' is null or r.ticket_type_id = (p_segment ->> 'ticket_type_id')::uuid)
     and (p_segment -> 'answer' is null or r.answers ->> (p_segment -> 'answer' ->> 'label') = p_segment -> 'answer' ->> 'value')
     and (p_channel = 'sms' or r.email is not null)
   order by case when p_channel = 'sms' then r.phone else lower(r.email) end, r.created_at;
$$;

create or replace function public.preview_blast(p_event uuid, p_channel text, p_body text, p_segment jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_org uuid;
  v_count integer;
  v_unit integer := public.blast_unit_cost(p_channel, coalesce(p_body, ''));
begin
  select org_id into v_org from public.events where id = p_event;
  if v_org is null or not public.is_org_member(v_org, array['owner', 'admin']::public.member_role[]) then
    raise exception 'FORBIDDEN';
  end if;
  select count(*) into v_count from public.blast_recipients(p_event, p_channel, p_segment);
  return jsonb_build_object('recipients', v_count, 'unit_cost', v_unit, 'cost', v_count * v_unit, 'balance', public.credit_balance(v_org));
end;
$$;

-- Debits credits and queues one blast.message per recipient, atomically.
create or replace function public.queue_blast(p_event uuid, p_channel text, p_subject text, p_body text, p_segment jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_event public.events;
  v_org_name text;
  v_count integer;
  v_unit integer;
  v_cost integer;
  v_balance integer;
  v_blast uuid;
begin
  if p_channel not in ('sms', 'email') then
    raise exception 'CHANNEL_INVALID';
  end if;
  if coalesce(trim(p_body), '') = '' or char_length(p_body) > 2000 then
    raise exception 'BODY_INVALID';
  end if;
  if p_channel = 'email' and coalesce(trim(p_subject), '') = '' then
    raise exception 'SUBJECT_REQUIRED';
  end if;

  select * into v_event from public.events where id = p_event;
  if not found or not public.is_org_member(v_event.org_id, array['owner', 'admin']::public.member_role[]) then
    raise exception 'FORBIDDEN';
  end if;

  -- Serialize spending per workspace so two blasts can't overdraw the balance
  perform pg_advisory_xact_lock(hashtext('credits:' || v_event.org_id::text));

  select count(*) into v_count from public.blast_recipients(p_event, p_channel, p_segment);
  if v_count = 0 then
    raise exception 'NO_RECIPIENTS';
  end if;
  v_unit := public.blast_unit_cost(p_channel, p_body);
  v_cost := v_count * v_unit;
  v_balance := public.credit_balance(v_event.org_id);
  if v_balance < v_cost then
    raise exception 'INSUFFICIENT_CREDITS';
  end if;

  insert into public.blasts (org_id, event_id, channel, subject, body, segment, recipients, cost, created_by)
  values (v_event.org_id, p_event, p_channel, nullif(trim(p_subject), ''), p_body, coalesce(p_segment, '{}'::jsonb), v_count, v_cost, auth.uid())
  returning id into v_blast;

  insert into public.credit_ledger (org_id, delta, reason, ref) values (v_event.org_id, -v_cost, 'blast', v_blast::text);

  select name into v_org_name from public.organizations where id = v_event.org_id;
  insert into public.automation_outbox (event_type, payload)
  select 'blast.message', jsonb_build_object(
           'blast_id', v_blast,
           'registration_id', br.registration_id,
           'channel', p_channel,
           'to', case when p_channel = 'sms' then br.phone else br.email end,
           'subject', nullif(trim(p_subject), ''),
           'text', replace(p_body, '{name}', split_part(br.full_name, ' ', 1)),
           'event', jsonb_build_object('id', v_event.id, 'slug', v_event.slug, 'title', v_event.title),
           'organizer', jsonb_build_object('name', v_org_name)
         )
    from public.blast_recipients(p_event, p_channel, p_segment) br;

  return jsonb_build_object('blast_id', v_blast, 'recipients', v_count, 'cost', v_cost, 'balance', v_balance - v_cost);
end;
$$;

-- ---------------------------------------------------------------------------
-- Payouts
-- ---------------------------------------------------------------------------
create type public.payout_status as enum ('requested', 'processing', 'paid', 'rejected');

create table public.payout_accounts (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  bank_code text not null,
  bank_name text not null,
  account_number text not null check (account_number ~ '^[0-9]{10}$'),
  account_name text not null,
  updated_at timestamptz not null default now()
);

create table public.payouts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  amount_kobo bigint not null check (amount_kobo > 0),
  status public.payout_status not null default 'requested',
  bank_code text not null,
  bank_name text not null,
  account_number text not null,
  account_name text not null,
  note text,
  requested_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create index payouts_org_idx on public.payouts (org_id, created_at desc);

-- Ticket money clears 24h after Flutterwave confirms it (settlement + chargeback buffer).
create or replace function public.org_balance(p_org uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with earned as (
    select
      coalesce(sum(r.amount_kobo - r.fee_kobo) filter (where p.verified_at <= now() - interval '24 hours'), 0) as cleared,
      coalesce(sum(r.amount_kobo - r.fee_kobo) filter (where p.verified_at > now() - interval '24 hours'), 0) as clearing
      from public.registrations r
      join public.events e on e.id = r.event_id
      join public.payments p on p.registration_id = r.id and p.purpose = 'ticket' and p.status = 'successful'
     where e.org_id = p_org and r.status = 'confirmed'
  ), out as (
    select coalesce(sum(amount_kobo) filter (where status in ('requested', 'processing')), 0) as in_progress,
           coalesce(sum(amount_kobo) filter (where status = 'paid'), 0) as paid
      from public.payouts where org_id = p_org
  )
  select jsonb_build_object(
    'cleared_kobo', earned.cleared,
    'clearing_kobo', earned.clearing,
    'in_progress_kobo', out.in_progress,
    'paid_kobo', out.paid,
    'available_kobo', greatest(earned.cleared - out.in_progress - out.paid, 0)
  )
  from earned, out;
$$;

-- Only the workspace owner can withdraw.
create or replace function public.request_payout(p_org uuid, p_amount_kobo bigint)
returns public.payouts
language plpgsql security definer set search_path = ''
as $$
declare
  v_account public.payout_accounts;
  v_available bigint;
  v_payout public.payouts;
begin
  if not public.is_org_member(p_org, array['owner']::public.member_role[]) then
    raise exception 'FORBIDDEN';
  end if;
  perform pg_advisory_xact_lock(hashtext('payout:' || p_org::text));

  select * into v_account from public.payout_accounts where org_id = p_org;
  if not found then
    raise exception 'NO_PAYOUT_ACCOUNT';
  end if;
  if p_amount_kobo < 100000 then
    raise exception 'BELOW_MINIMUM'; -- ₦1,000
  end if;
  v_available := (public.org_balance(p_org) ->> 'available_kobo')::bigint;
  if p_amount_kobo > v_available then
    raise exception 'INSUFFICIENT_BALANCE';
  end if;

  insert into public.payouts (org_id, amount_kobo, bank_code, bank_name, account_number, account_name, requested_by)
  values (p_org, p_amount_kobo, v_account.bank_code, v_account.bank_name, v_account.account_number, v_account.account_name, auth.uid())
  returning * into v_payout;
  return v_payout;
end;
$$;

-- Every payout insert/status change is announced: ops act on "requested",
-- organizers hear about "paid"/"rejected".
create or replace function public.on_payout_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.status in ('paid', 'rejected') and new.processed_at is null then
    new.processed_at := now();
  end if;
  insert into public.automation_outbox (event_type, payload)
  select case when tg_op = 'INSERT' then 'payout.requested' else 'payout.updated' end,
         jsonb_build_object(
           'payout', jsonb_build_object('id', new.id, 'amount_kobo', new.amount_kobo, 'status', new.status, 'note', new.note,
                                        'bank_name', new.bank_name, 'account_number', new.account_number, 'account_name', new.account_name),
           'organizer', jsonb_build_object('org_id', o.id, 'name', o.name, 'email', u.email)
         )
    from public.organizations o join auth.users u on u.id = o.owner_id
   where o.id = new.org_id;
  return new;
end;
$$;

create trigger payouts_changed
  before insert or update of status on public.payouts
  for each row execute function public.on_payout_change();

-- ---------------------------------------------------------------------------
-- Privileges and RLS
-- ---------------------------------------------------------------------------
revoke execute on function public.queue_due_reminders() from public, anon, authenticated;
revoke execute on function public.queue_payment_nudges() from public, anon, authenticated;
revoke execute on function public.record_credit_topup(text, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.blast_recipients(uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.credit_balance(uuid) from public, anon;
revoke execute on function public.org_balance(uuid) from public, anon;
revoke execute on function public.preview_blast(uuid, text, text, jsonb) from public, anon;
revoke execute on function public.queue_blast(uuid, text, text, text, jsonb) from public, anon;
revoke execute on function public.request_payout(uuid, bigint) from public, anon;

grant execute on function
  public.queue_due_reminders(),
  public.queue_payment_nudges(),
  public.record_credit_topup(text, text, bigint, jsonb),
  public.blast_recipients(uuid, text, jsonb),
  public.credit_balance(uuid),
  public.org_balance(uuid)
to service_role;
grant execute on function
  public.preview_blast(uuid, text, text, jsonb),
  public.queue_blast(uuid, text, text, text, jsonb),
  public.request_payout(uuid, bigint)
to authenticated;

-- credit_balance/org_balance are called by members for their own workspace. They are
-- wrapped so a member can't read another workspace's numbers.
create or replace function public.my_credit_balance(p_org uuid)
returns integer
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_org_member(p_org) then
    raise exception 'FORBIDDEN';
  end if;
  return public.credit_balance(p_org);
end;
$$;

create or replace function public.my_org_balance(p_org uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_org_member(p_org, array['owner', 'admin']::public.member_role[]) then
    raise exception 'FORBIDDEN';
  end if;
  return public.org_balance(p_org);
end;
$$;

revoke execute on function public.credit_balance(uuid) from authenticated;
revoke execute on function public.org_balance(uuid) from authenticated;
revoke execute on function public.my_credit_balance(uuid) from public, anon;
revoke execute on function public.my_org_balance(uuid) from public, anon;
grant execute on function public.my_credit_balance(uuid), public.my_org_balance(uuid) to authenticated, service_role;

alter table public.reminder_runs enable row level security;
alter table public.credit_ledger enable row level security;
alter table public.blasts enable row level security;
alter table public.payout_accounts enable row level security;
alter table public.payouts enable row level security;

create policy "members read reminder runs" on public.reminder_runs
  for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id)));
create policy "members read ledger" on public.credit_ledger
  for select to authenticated using (public.is_org_member(org_id));
create policy "members read blasts" on public.blasts
  for select to authenticated using (public.is_org_member(org_id));
create policy "admins read payout account" on public.payout_accounts
  for select to authenticated using (public.is_org_member(org_id, array['owner', 'admin']::public.member_role[]));
create policy "admins read payouts" on public.payouts
  for select to authenticated using (public.is_org_member(org_id, array['owner', 'admin']::public.member_role[]));
-- payout_accounts are written by the server after Flutterwave verifies the account name.

-- Payments now include credit top-ups; let members see their own
create policy "members read credit payments" on public.payments
  for select to authenticated using (purpose = 'credits' and public.is_org_member(org_id));
