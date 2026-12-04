-- Table and seat assignment. Tables belong to an event, or to one of its ceremonies (the reception
-- hall and the family compound don't share tables). A confirmed guest has at most one seat per
-- ceremony, a seat holds one guest, and the gate and the ticket show where to sit.

create table public.seating_tables (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  ceremony_id uuid references public.event_ceremonies (id) on delete cascade, -- null: the whole event
  name text not null check (char_length(trim(name)) between 1 and 40),
  seats integer not null check (seats between 1 and 50),
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index seating_tables_name_idx on public.seating_tables (event_id, ceremony_id, lower(name)) nulls not distinct;
create index seating_tables_event_idx on public.seating_tables (event_id, sort);
create trigger seating_tables_limit before insert on public.seating_tables for each row execute function public.ariya_limit_rows(300);

create table public.seat_assignments (
  table_id uuid not null references public.seating_tables (id) on delete cascade,
  seat_no integer not null check (seat_no >= 1),
  registration_id uuid not null references public.registrations (id) on delete cascade,
  ceremony_id uuid, -- always the table's ceremony; kept here for the one-seat-per-ceremony rule
  created_at timestamptz not null default now(),
  primary key (table_id, seat_no),
  unique nulls not distinct (registration_id, ceremony_id)
);

-- Everyone on the team can see the plan (ushers need it). Owners and admins edit tables; seats are
-- only ever assigned through the functions below.
alter table public.seating_tables enable row level security;
alter table public.seat_assignments enable row level security;
create policy "members read tables" on public.seating_tables
  for select to authenticated using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id)));
create policy "admins manage tables" on public.seating_tables
  for all to authenticated using (public.is_event_admin(event_id)) with check (public.is_event_admin(event_id));
create policy "members read seats" on public.seat_assignments
  for select to authenticated using (exists (
    select 1 from public.seating_tables t join public.events e on e.id = t.event_id where t.id = table_id and public.is_org_member(e.org_id)));

create function public.check_seating_table()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.event_id <> old.event_id then
    raise exception 'FORBIDDEN';
  end if;
  if new.ceremony_id is not null and not exists (select 1 from public.event_ceremonies c where c.id = new.ceremony_id and c.event_id = new.event_id) then
    raise exception 'CEREMONY_INVALID';
  end if;
  if tg_op = 'UPDATE' and new.seats < old.seats and exists (select 1 from public.seat_assignments a where a.table_id = new.id and a.seat_no > new.seats) then
    raise exception 'SEATS_IN_USE';
  end if;
  return new;
end;
$$;
create trigger seating_tables_check before insert or update on public.seating_tables
  for each row execute function public.check_seating_table();

-- A table moved to another ceremony keeps the guests who attend it and aren't already seated there
create function public.move_seating_table_guests()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.seat_assignments a
   where a.table_id = new.id
     and (
       (new.ceremony_id is not null and not exists (select 1 from public.registration_ceremonies rc where rc.registration_id = a.registration_id and rc.ceremony_id = new.ceremony_id))
       or exists (select 1 from public.seat_assignments o where o.registration_id = a.registration_id and o.table_id <> new.id and o.ceremony_id is not distinct from new.ceremony_id)
     );
  update public.seat_assignments set ceremony_id = new.ceremony_id where table_id = new.id;
  return null;
end;
$$;
create trigger seating_tables_moved after update of ceremony_id on public.seating_tables
  for each row when (old.ceremony_id is distinct from new.ceremony_id) execute function public.move_seating_table_guests();

-- Lowest free seat at a table, or null when it is full
create function public.free_seat(p_table uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select min(s)::int
    from public.seating_tables t, generate_series(1, t.seats) s
   where t.id = p_table and not exists (select 1 from public.seat_assignments a where a.table_id = t.id and a.seat_no = s);
$$;

-- Can this registration sit at a table for this ceremony?
create function public.may_be_seated(p_event uuid, p_ceremony uuid, p_registration uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.registrations r
     where r.id = p_registration and r.event_id = p_event and r.status = 'confirmed'
       and (p_ceremony is null or exists (select 1 from public.registration_ceremonies rc where rc.registration_id = r.id and rc.ceremony_id = p_ceremony)));
$$;

-- Seat several guests at one table (all or nothing). Guests already at this table keep their seat;
-- guests seated elsewhere for the same ceremony move here.
create function public.seat_guests(p_table uuid, p_registrations uuid[])
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_table public.seating_tables;
  v_reg uuid;
  v_seat integer;
  v_count integer := 0;
begin
  select * into v_table from public.seating_tables where id = p_table;
  if not found or not public.is_event_admin(v_table.event_id) then
    raise exception 'FORBIDDEN';
  end if;
  perform pg_advisory_xact_lock(hashtext('seating:' || v_table.event_id::text));

  for v_reg in select x from unnest(p_registrations) with ordinality as u(x, n) group by x order by min(n) loop
    if not public.may_be_seated(v_table.event_id, v_table.ceremony_id, v_reg) then
      raise exception 'GUEST_INVALID';
    end if;
    if exists (select 1 from public.seat_assignments where table_id = p_table and registration_id = v_reg) then
      continue;
    end if;
    delete from public.seat_assignments where registration_id = v_reg and ceremony_id is not distinct from v_table.ceremony_id;
    v_seat := public.free_seat(p_table);
    if v_seat is null then
      raise exception 'TABLE_FULL';
    end if;
    insert into public.seat_assignments (table_id, seat_no, registration_id, ceremony_id) values (p_table, v_seat, v_reg, v_table.ceremony_id);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Give a seated guest a particular seat at their table; whoever was in it takes theirs (a swap)
create function public.set_seat(p_table uuid, p_registration uuid, p_seat integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_table public.seating_tables;
  v_old integer;
  v_other uuid;
begin
  select * into v_table from public.seating_tables where id = p_table;
  if not found or not public.is_event_admin(v_table.event_id) then
    raise exception 'FORBIDDEN';
  end if;
  perform pg_advisory_xact_lock(hashtext('seating:' || v_table.event_id::text));
  if p_seat is null or p_seat < 1 or p_seat > v_table.seats then
    raise exception 'SEAT_INVALID';
  end if;
  select seat_no into v_old from public.seat_assignments where table_id = p_table and registration_id = p_registration;
  if v_old is null then
    raise exception 'GUEST_INVALID';
  end if;
  if v_old = p_seat then
    return;
  end if;
  select registration_id into v_other from public.seat_assignments where table_id = p_table and seat_no = p_seat;
  delete from public.seat_assignments where table_id = p_table and registration_id in (p_registration, v_other);
  insert into public.seat_assignments (table_id, seat_no, registration_id, ceremony_id) values (p_table, p_seat, p_registration, v_table.ceremony_id);
  if v_other is not null then
    insert into public.seat_assignments (table_id, seat_no, registration_id, ceremony_id) values (p_table, v_old, v_other, v_table.ceremony_id);
  end if;
end;
$$;

create function public.unseat_guest(p_table uuid, p_registration uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_event uuid;
begin
  select event_id into v_event from public.seating_tables where id = p_table;
  if v_event is null or not public.is_event_admin(v_event) then
    raise exception 'FORBIDDEN';
  end if;
  delete from public.seat_assignments where table_id = p_table and registration_id = p_registration;
end;
$$;

-- Seat everyone who has no seat yet. Parties (an invited guest and their plus-ones) stay together:
-- at the table they already occupy if it has room, else the first table that fits them all. Only
-- when no table can take a whole party is it split. Largest parties first.
create function public.auto_seat(p_event uuid, p_ceremony uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_party record;
  v_table uuid;
  v_reg uuid;
  v_seated integer := 0;
  v_left integer := 0;
begin
  if not public.is_event_admin(p_event) then
    raise exception 'FORBIDDEN';
  end if;
  perform public.ceremony_for_event(p_event, p_ceremony);
  perform pg_advisory_xact_lock(hashtext('seating:' || p_event::text));

  for v_party in
    select coalesce(r.invitation_id, r.id) as party, array_agg(r.id order by r.created_at, r.id) as members
      from public.registrations r
     where r.event_id = p_event
       and public.may_be_seated(p_event, p_ceremony, r.id)
       and not exists (select 1 from public.seat_assignments a where a.registration_id = r.id and a.ceremony_id is not distinct from p_ceremony)
     group by 1
     order by count(*) desc, min(r.created_at), 1
  loop
    select t.id into v_table
      from public.seating_tables t
     where t.event_id = p_event and t.ceremony_id is not distinct from p_ceremony
       and t.seats - (select count(*) from public.seat_assignments a where a.table_id = t.id) >= cardinality(v_party.members)
     order by exists (
                select 1 from public.seat_assignments a join public.registrations r on r.id = a.registration_id
                 where a.table_id = t.id and r.invitation_id = v_party.party) desc,
              t.sort, t.created_at, t.name
     limit 1;

    foreach v_reg in array v_party.members loop
      if v_table is null or public.free_seat(v_table) is null then
        -- Splitting the party: take any free seat
        select t.id into v_table from public.seating_tables t
         where t.event_id = p_event and t.ceremony_id is not distinct from p_ceremony and public.free_seat(t.id) is not null
         order by t.sort, t.created_at, t.name limit 1;
      end if;
      if v_table is null then
        v_left := v_left + 1;
      else
        insert into public.seat_assignments (table_id, seat_no, registration_id, ceremony_id)
        values (v_table, public.free_seat(v_table), v_reg, p_ceremony);
        v_seated := v_seated + 1;
      end if;
    end loop;
  end loop;

  return jsonb_build_object('seated', v_seated, 'left', v_left);
end;
$$;

-- Where a guest sits at a ceremony. A plan made for the whole event (before ceremonies were added)
-- applies until that ceremony has its own.
create function public.seat_of(p_registration uuid, p_ceremony uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('table', t.name, 'seat', a.seat_no)
    from public.seat_assignments a join public.seating_tables t on t.id = a.table_id
   where a.registration_id = p_registration and (a.ceremony_id is null or a.ceremony_id = p_ceremony)
   order by a.ceremony_id nulls last
   limit 1;
$$;

-- The gate sees the seat: online results and the offline list both carry it
create or replace function public.check_in_ticket(p_event uuid, p_lookup text, p_ceremony uuid, p_user uuid, p_link uuid, p_force boolean default false)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ticket public.tickets;
  v_reg public.registrations;
  v_at timestamptz;
  v_already boolean;
  v_override boolean := false;
begin
  perform public.ceremony_for_event(p_event, p_ceremony);
  select * into v_ticket from public.tickets
   where event_id = p_event and (token = p_lookup or code = upper(p_lookup))
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;
  select * into v_reg from public.registrations where id = v_ticket.registration_id;

  if p_ceremony is null then
    v_already := v_ticket.checked_in_at is not null;
    if not v_already then
      update public.tickets set checked_in_at = now(), checked_in_by = p_user, checked_in_via = p_link where id = v_ticket.id
      returning * into v_ticket;
    end if;
    v_at := v_ticket.checked_in_at;
  else
    if not exists (select 1 from public.registration_ceremonies where registration_id = v_reg.id and ceremony_id = p_ceremony) then
      if not coalesce(p_force, false) then
        return jsonb_build_object(
          'ok', false,
          'reason', 'WRONG_CEREMONY',
          'code', v_ticket.code,
          'guest', jsonb_build_object('name', v_reg.full_name, 'phone', v_reg.phone),
          'ceremonies', coalesce((
            select jsonb_agg(c.name order by c.starts_at) from public.registration_ceremonies rc
              join public.event_ceremonies c on c.id = rc.ceremony_id where rc.registration_id = v_reg.id), '[]'::jsonb)
        );
      end if;
      insert into public.registration_ceremonies (registration_id, ceremony_id) values (v_reg.id, p_ceremony);
      v_override := true;
    end if;
    select checked_in_at into v_at from public.ceremony_check_ins where ticket_id = v_ticket.id and ceremony_id = p_ceremony;
    v_already := v_at is not null;
    if not v_already then
      insert into public.ceremony_check_ins (ticket_id, ceremony_id, checked_in_by, checked_in_via, override)
      values (v_ticket.id, p_ceremony, p_user, p_link, v_override) returning checked_in_at into v_at;
      update public.tickets set checked_in_at = v_at, checked_in_by = p_user, checked_in_via = p_link
       where id = v_ticket.id and checked_in_at is null;
    end if;
  end if;

  if p_link is not null then
    update public.gate_links set last_used_at = now() where id = p_link;
  end if;
  return jsonb_build_object(
    'ok', true,
    'already_checked_in', v_already,
    'checked_in_at', v_at,
    'code', v_ticket.code,
    'guest', jsonb_build_object('name', v_reg.full_name, 'phone', v_reg.phone),
    'answers', v_reg.answers,
    'seat', public.seat_of(v_reg.id, p_ceremony)
  );
end;
$$;

create or replace function public.roster_json(p_event uuid, p_mask boolean, p_ceremony uuid default null)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'code', t.code,
           'token', t.token,
           'name', r.full_name,
           'phone', case when p_mask then '••••' || right(r.phone, 4) else r.phone end,
           'type', tt.name,
           'answers', r.answers,
           'checked_in_at', case when p_ceremony is null then t.checked_in_at else cc.checked_in_at end,
           'allowed', p_ceremony is null or exists (select 1 from public.registration_ceremonies rc where rc.registration_id = r.id and rc.ceremony_id = p_ceremony),
           'ceremonies', coalesce((
             select jsonb_agg(c.name order by c.starts_at) from public.registration_ceremonies rc
               join public.event_ceremonies c on c.id = rc.ceremony_id where rc.registration_id = r.id), '[]'::jsonb),
           'seat', public.seat_of(r.id, p_ceremony)
         ) order by r.full_name), '[]'::jsonb)
    from public.tickets t
    join public.registrations r on r.id = t.registration_id
    join public.ticket_types tt on tt.id = r.ticket_type_id
    left join public.ceremony_check_ins cc on cc.ticket_id = t.id and cc.ceremony_id = p_ceremony
   where t.event_id = p_event and r.status = 'confirmed';
$$;

revoke execute on function public.check_seating_table() from public, anon, authenticated;
revoke execute on function public.move_seating_table_guests() from public, anon, authenticated;
revoke execute on function public.free_seat(uuid) from public, anon, authenticated;
revoke execute on function public.may_be_seated(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.seat_of(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.seat_guests(uuid, uuid[]) from public, anon;
revoke execute on function public.set_seat(uuid, uuid, integer) from public, anon;
revoke execute on function public.unseat_guest(uuid, uuid) from public, anon;
revoke execute on function public.auto_seat(uuid, uuid) from public, anon;
grant execute on function public.seat_guests(uuid, uuid[]), public.set_seat(uuid, uuid, integer), public.unseat_guest(uuid, uuid), public.auto_seat(uuid, uuid) to authenticated;
grant execute on function public.free_seat(uuid), public.may_be_seated(uuid, uuid, uuid), public.seat_of(uuid, uuid) to service_role;
