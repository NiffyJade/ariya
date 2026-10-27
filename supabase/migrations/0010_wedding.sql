-- The couple's page: story, programme and photos; aso-ebi orders; cash gifts.
-- Gifts and aso-ebi payments go through the same Flutterwave flow and land in the same workspace
-- balance as ticket sales. Everything public is rendered by the server with the service role, so none
-- of these tables is readable by the public through the API; owners and admins manage them with RLS.
-- Orders and gifts are written only by the functions below (amounts can't be edited from the browser).

create table public.wedding_pages (
  event_id uuid primary key references public.events (id) on delete cascade,
  couple_names text not null default '' check (char_length(couple_names) <= 100),
  tagline text not null default '' check (char_length(tagline) <= 120),
  story text not null default '' check (char_length(story) <= 4000),
  dress_code text not null default '' check (char_length(dress_code) <= 300),
  transfer_details text not null default '' check (char_length(transfer_details) <= 500),
  cover_path text check (cover_path is null or char_length(cover_path) <= 200),
  published boolean not null default false,
  aso_ebi_enabled boolean not null default false,
  gifts_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.wedding_schedule (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  starts_at timestamptz not null,
  title text not null check (char_length(title) between 1 and 100),
  place text not null default '' check (char_length(place) <= 100)
);
create index wedding_schedule_idx on public.wedding_schedule (event_id, starts_at);

create table public.wedding_photos (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  path text not null check (char_length(path) <= 200),
  caption text not null default '' check (char_length(caption) <= 120),
  created_at timestamptz not null default now()
);
create index wedding_photos_idx on public.wedding_photos (event_id, created_at);

create table public.aso_ebi_options (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  description text not null default '' check (char_length(description) <= 500),
  price_kobo bigint not null check (price_kobo >= 10000 and price_kobo <= 100000000000),
  quantity integer check (quantity is null or quantity > 0), -- null = unlimited
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index aso_ebi_options_idx on public.aso_ebi_options (event_id, created_at);

create table public.aso_ebi_orders (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  option_id uuid references public.aso_ebi_options (id) on delete set null,
  option_name text not null,
  full_name text not null check (char_length(full_name) between 2 and 100),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email text not null check (char_length(email) between 3 and 120),
  quantity integer not null check (quantity between 1 and 20),
  note text not null default '' check (char_length(note) <= 300),
  amount_kobo bigint not null check (amount_kobo > 0),
  fee_kobo bigint not null default 0 check (fee_kobo >= 0),
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  collected boolean not null default false,
  receipt_token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index aso_ebi_orders_idx on public.aso_ebi_orders (event_id, created_at desc);

create table public.gifts (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  giver_name text not null check (char_length(giver_name) between 1 and 100),
  phone text check (phone is null or phone ~ '^\+[1-9][0-9]{7,14}$'),
  email text not null check (char_length(email) between 3 and 120),
  amount_kobo bigint not null check (amount_kobo > 0),
  fee_kobo bigint not null default 0 check (fee_kobo >= 0),
  message text not null default '' check (char_length(message) <= 500),
  show_message boolean not null default false, -- the giver agreed to show their message on the page
  anonymous boolean not null default false, -- hide their name on the page
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  receipt_token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index gifts_idx on public.gifts (event_id, created_at desc);

-- Small caps so a page can't be turned into a dumping ground
create function public.ariya_limit_rows()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_max integer := tg_argv[0]::integer;
  v_count integer;
begin
  execute format('select count(*) from %I.%I where event_id = $1', tg_table_schema, tg_table_name) into v_count using new.event_id;
  if v_count >= v_max then
    raise exception 'LIMIT_REACHED';
  end if;
  return new;
end;
$$;
create trigger wedding_schedule_limit before insert on public.wedding_schedule for each row execute function public.ariya_limit_rows(25);
create trigger wedding_photos_limit before insert on public.wedding_photos for each row execute function public.ariya_limit_rows(12);
create trigger aso_ebi_options_limit before insert on public.aso_ebi_options for each row execute function public.ariya_limit_rows(15);

-- Row level security: owners and admins only. Staff run the gate; they don't see money or the couple's page admin.
alter table public.wedding_pages enable row level security;
alter table public.wedding_schedule enable row level security;
alter table public.wedding_photos enable row level security;
alter table public.aso_ebi_options enable row level security;
alter table public.aso_ebi_orders enable row level security;
alter table public.gifts enable row level security;

create function public.is_event_admin(p_event uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.events e
     where e.id = p_event and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])
  );
$$;

create policy "admins manage wedding pages" on public.wedding_pages
  for all to authenticated using (public.is_event_admin(event_id)) with check (public.is_event_admin(event_id));
create policy "admins manage wedding schedule" on public.wedding_schedule
  for all to authenticated using (public.is_event_admin(event_id)) with check (public.is_event_admin(event_id));
create policy "admins manage wedding photos" on public.wedding_photos
  for all to authenticated using (public.is_event_admin(event_id)) with check (public.is_event_admin(event_id));
create policy "admins manage aso-ebi options" on public.aso_ebi_options
  for all to authenticated using (public.is_event_admin(event_id)) with check (public.is_event_admin(event_id));
create policy "admins read aso-ebi orders" on public.aso_ebi_orders
  for select to authenticated using (public.is_event_admin(event_id));
create policy "admins read gifts" on public.gifts
  for select to authenticated using (public.is_event_admin(event_id));

-- Payments: two more kinds
alter table public.payments
  add column aso_ebi_order_id uuid references public.aso_ebi_orders (id) on delete cascade,
  add column gift_id uuid references public.gifts (id) on delete cascade;
alter table public.payments drop constraint payments_purpose_check;
alter table public.payments drop constraint payments_purpose_fields;
alter table public.payments add constraint payments_purpose_check check (purpose in ('ticket', 'credits', 'aso_ebi', 'gift'));
alter table public.payments add constraint payments_purpose_fields check (
  (purpose = 'ticket' and registration_id is not null)
  or (purpose = 'credits' and org_id is not null and credits > 0)
  or (purpose = 'aso_ebi' and aso_ebi_order_id is not null)
  or (purpose = 'gift' and gift_id is not null)
);
create policy "admins read aso-ebi and gift payments" on public.payments
  for select to authenticated
  using (
    (purpose = 'aso_ebi' and exists (select 1 from public.aso_ebi_orders o where o.id = aso_ebi_order_id and public.is_event_admin(o.event_id)))
    or (purpose = 'gift' and exists (select 1 from public.gifts g where g.id = gift_id and public.is_event_admin(g.event_id)))
  );

-- A ticket settlement must never act on another kind of payment (it used to look up by tx_ref alone)
create or replace function public.record_successful_payment(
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
  select * into v_payment from public.payments where tx_ref = p_tx_ref and purpose = 'ticket' for update;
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

-- Stock: paid orders plus pending ones younger than 30 minutes (checkout hold)
create function public.aso_ebi_taken(p_option uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(quantity), 0)::int from public.aso_ebi_orders
   where option_id = p_option and (status = 'paid' or (status = 'pending' and created_at > now() - interval '30 minutes'));
$$;

-- Is this event's couple page live, with the given feature on?
create function public.wedding_open(p_event uuid, p_feature text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.events e join public.wedding_pages w on w.event_id = e.id
     where e.id = p_event and e.status = 'published' and w.published
       and case p_feature when 'aso_ebi' then w.aso_ebi_enabled when 'gifts' then w.gifts_enabled else true end
  );
$$;

-- The order's total must be the option's price x quantity (+ the fee when guests pay it). The server
-- computes the fee; the database checks the arithmetic so a tampered amount can't get through.
create function public.create_aso_ebi_order(
  p_event uuid, p_option uuid, p_name text, p_phone text, p_email text,
  p_quantity integer, p_note text, p_amount_kobo bigint, p_fee_kobo bigint
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_option public.aso_ebi_options;
  v_event public.events;
  v_order public.aso_ebi_orders;
begin
  if not public.wedding_open(p_event, 'aso_ebi') then
    raise exception 'ORDERS_CLOSED';
  end if;
  select * into v_event from public.events where id = p_event;
  if now() >= coalesce(v_event.ends_at, v_event.starts_at + interval '12 hours') then
    raise exception 'EVENT_ENDED';
  end if;
  select * into v_option from public.aso_ebi_options where id = p_option and event_id = p_event for update;
  if not found or not v_option.active then
    raise exception 'OPTION_UNAVAILABLE';
  end if;
  if p_quantity < 1 or p_quantity > 20 then
    raise exception 'QUANTITY_INVALID';
  end if;
  if v_option.quantity is not null and public.aso_ebi_taken(p_option) + p_quantity > v_option.quantity then
    raise exception 'SOLD_OUT';
  end if;
  if p_fee_kobo < 0 or p_amount_kobo <> v_option.price_kobo * p_quantity + (case when v_event.fee_mode = 'pass' then p_fee_kobo else 0 end) then
    raise exception 'AMOUNT_INVALID';
  end if;
  insert into public.aso_ebi_orders (event_id, option_id, option_name, full_name, phone, email, quantity, note, amount_kobo, fee_kobo)
  values (p_event, p_option, v_option.name, p_name, p_phone, lower(trim(p_email)), p_quantity, coalesce(p_note, ''), p_amount_kobo, p_fee_kobo)
  returning * into v_order;
  return jsonb_build_object('order_id', v_order.id, 'receipt_token', v_order.receipt_token);
end;
$$;

create function public.create_gift(
  p_event uuid, p_name text, p_phone text, p_email text, p_amount_kobo bigint, p_fee_kobo bigint,
  p_message text, p_show_message boolean, p_anonymous boolean
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_event public.events;
  v_base bigint;
  v_gift public.gifts;
begin
  if not public.wedding_open(p_event, 'gifts') then
    raise exception 'GIFTS_CLOSED';
  end if;
  select * into v_event from public.events where id = p_event;
  v_base := p_amount_kobo - case when v_event.fee_mode = 'pass' then p_fee_kobo else 0 end;
  if p_fee_kobo < 0 or v_base < 10000 or v_base > 500000000 then
    raise exception 'AMOUNT_INVALID'; -- gifts are ₦100 to ₦5,000,000
  end if;
  insert into public.gifts (event_id, giver_name, phone, email, amount_kobo, fee_kobo, message, show_message, anonymous)
  values (p_event, p_name, nullif(p_phone, ''), lower(trim(p_email)), p_amount_kobo, p_fee_kobo, coalesce(p_message, ''), coalesce(p_show_message, false), coalesce(p_anonymous, false))
  returning * into v_gift;
  return jsonb_build_object('gift_id', v_gift.id, 'receipt_token', v_gift.receipt_token);
end;
$$;

-- What n8n receives
create function public.aso_ebi_payload(p_order uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'order', jsonb_build_object('id', o.id, 'option_name', o.option_name, 'quantity', o.quantity, 'amount_kobo', o.amount_kobo, 'note', o.note, 'receipt_token', o.receipt_token),
    'buyer', jsonb_build_object('name', o.full_name, 'phone', o.phone, 'email', o.email),
    'event', jsonb_build_object('id', e.id, 'slug', e.slug, 'title', e.title),
    'couple', coalesce(nullif(w.couple_names, ''), e.title),
    'organizer', jsonb_build_object('org_id', org.id, 'name', org.name, 'email', u.email)
  )
  from public.aso_ebi_orders o
  join public.events e on e.id = o.event_id
  left join public.wedding_pages w on w.event_id = e.id
  join public.organizations org on org.id = e.org_id
  join auth.users u on u.id = org.owner_id
  where o.id = p_order;
$$;

create function public.gift_payload(p_gift uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'gift', jsonb_build_object('id', g.id, 'amount_kobo', g.amount_kobo, 'message', g.message, 'anonymous', g.anonymous, 'receipt_token', g.receipt_token),
    'giver', jsonb_build_object('name', g.giver_name, 'phone', g.phone, 'email', g.email),
    'event', jsonb_build_object('id', e.id, 'slug', e.slug, 'title', e.title),
    'couple', coalesce(nullif(w.couple_names, ''), e.title),
    'organizer', jsonb_build_object('org_id', org.id, 'name', org.name, 'email', u.email)
  )
  from public.gifts g
  join public.events e on e.id = g.event_id
  left join public.wedding_pages w on w.event_id = e.id
  join public.organizations org on org.id = e.org_id
  join auth.users u on u.id = org.owner_id
  where g.id = p_gift;
$$;

-- Verified payments. Idempotent on tx_ref: a replayed redirect or webhook changes nothing and queues nothing.
create function public.record_aso_ebi_payment(p_tx_ref text, p_provider_tx_id text, p_amount_kobo bigint, p_raw jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_payment public.payments;
  v_order public.aso_ebi_orders;
  v_slug text;
begin
  select * into v_payment from public.payments where tx_ref = p_tx_ref and purpose = 'aso_ebi' for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND';
  end if;
  if p_amount_kobo < v_payment.amount_kobo then
    raise exception 'AMOUNT_MISMATCH';
  end if;
  update public.payments
     set status = 'successful', provider_tx_id = coalesce(provider_tx_id, p_provider_tx_id), raw = coalesce(raw, p_raw), verified_at = coalesce(verified_at, now())
   where id = v_payment.id;
  select * into v_order from public.aso_ebi_orders where id = v_payment.aso_ebi_order_id for update;
  if v_order.status <> 'paid' then
    update public.aso_ebi_orders set status = 'paid', paid_at = now() where id = v_order.id returning * into v_order;
    insert into public.automation_outbox (event_type, payload) values ('aso_ebi.paid', public.aso_ebi_payload(v_order.id));
  end if;
  select slug into v_slug from public.events where id = v_order.event_id;
  return jsonb_build_object('receipt_token', v_order.receipt_token, 'slug', v_slug);
end;
$$;

create function public.record_gift_payment(p_tx_ref text, p_provider_tx_id text, p_amount_kobo bigint, p_raw jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_payment public.payments;
  v_gift public.gifts;
  v_slug text;
begin
  select * into v_payment from public.payments where tx_ref = p_tx_ref and purpose = 'gift' for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND';
  end if;
  if p_amount_kobo < v_payment.amount_kobo then
    raise exception 'AMOUNT_MISMATCH';
  end if;
  update public.payments
     set status = 'successful', provider_tx_id = coalesce(provider_tx_id, p_provider_tx_id), raw = coalesce(raw, p_raw), verified_at = coalesce(verified_at, now())
   where id = v_payment.id;
  select * into v_gift from public.gifts where id = v_payment.gift_id for update;
  if v_gift.status <> 'paid' then
    update public.gifts set status = 'paid', paid_at = now() where id = v_gift.id returning * into v_gift;
    insert into public.automation_outbox (event_type, payload) values ('gift.received', public.gift_payload(v_gift.id));
  end if;
  select slug into v_slug from public.events where id = v_gift.event_id;
  return jsonb_build_object('receipt_token', v_gift.receipt_token, 'slug', v_slug);
end;
$$;

-- Owners and admins tick off fabric that has been collected
create function public.set_order_collected(p_order uuid, p_collected boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_event uuid;
begin
  select event_id into v_event from public.aso_ebi_orders where id = p_order;
  if v_event is null or not public.is_event_admin(v_event) then
    raise exception 'FORBIDDEN';
  end if;
  update public.aso_ebi_orders set collected = p_collected where id = p_order and status = 'paid';
end;
$$;

-- Balance now includes aso-ebi and gift money (net of fees), clearing 24h after each payment like tickets
create or replace function public.org_balance(p_org uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with rows as (
    select p.verified_at, r.amount_kobo - r.fee_kobo as net
      from public.payments p
      join public.registrations r on r.id = p.registration_id
      join public.events e on e.id = r.event_id
     where p.purpose = 'ticket' and p.status = 'successful' and r.status = 'confirmed' and e.org_id = p_org
    union all
    select p.verified_at, o.amount_kobo - o.fee_kobo
      from public.payments p
      join public.aso_ebi_orders o on o.id = p.aso_ebi_order_id
      join public.events e on e.id = o.event_id
     where p.purpose = 'aso_ebi' and p.status = 'successful' and o.status = 'paid' and e.org_id = p_org
    union all
    select p.verified_at, g.amount_kobo - g.fee_kobo
      from public.payments p
      join public.gifts g on g.id = p.gift_id
      join public.events e on e.id = g.event_id
     where p.purpose = 'gift' and p.status = 'successful' and g.status = 'paid' and e.org_id = p_org
  ), earned as (
    select coalesce(sum(net) filter (where verified_at <= now() - interval '24 hours'), 0) as cleared,
           coalesce(sum(net) filter (where verified_at > now() - interval '24 hours'), 0) as clearing
      from rows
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

-- Photos live in a public bucket (written only by the server with the service role)
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('wedding-photos', 'wedding-photos', true, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
  end if;
end $$;

revoke execute on function public.is_event_admin(uuid) from public, anon;
revoke execute on function public.aso_ebi_taken(uuid) from public, anon, authenticated;
revoke execute on function public.wedding_open(uuid, text) from public, anon, authenticated;
revoke execute on function public.create_aso_ebi_order(uuid, uuid, text, text, text, integer, text, bigint, bigint) from public, anon, authenticated;
revoke execute on function public.create_gift(uuid, text, text, text, bigint, bigint, text, boolean, boolean) from public, anon, authenticated;
revoke execute on function public.aso_ebi_payload(uuid) from public, anon, authenticated;
revoke execute on function public.gift_payload(uuid) from public, anon, authenticated;
revoke execute on function public.record_aso_ebi_payment(text, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.record_gift_payment(text, text, bigint, jsonb) from public, anon, authenticated;
revoke execute on function public.set_order_collected(uuid, boolean) from public, anon;
grant execute on function public.is_event_admin(uuid), public.set_order_collected(uuid, boolean) to authenticated;
grant execute on function
  public.is_event_admin(uuid),
  public.aso_ebi_taken(uuid),
  public.wedding_open(uuid, text),
  public.create_aso_ebi_order(uuid, uuid, text, text, text, integer, text, bigint, bigint),
  public.create_gift(uuid, text, text, text, bigint, bigint, text, boolean, boolean),
  public.aso_ebi_payload(uuid),
  public.gift_payload(uuid),
  public.record_aso_ebi_payment(text, text, bigint, jsonb),
  public.record_gift_payment(text, text, bigint, jsonb)
to service_role;
