-- Several ceremonies under one event: a traditional wedding, the church service and the reception,
-- each with its own time and venue. Guests choose which they will attend, their one ticket covers
-- those, and the gate checks guests in per ceremony. Events without ceremonies work exactly as before.

create table public.event_ceremonies (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 60),
  starts_at timestamptz not null,
  ends_at timestamptz check (ends_at is null or ends_at > starts_at),
  venue_name text not null default '' check (char_length(venue_name) <= 120),
  venue_address text not null default '' check (char_length(venue_address) <= 200),
  city text not null default '' check (char_length(city) <= 60),
  created_at timestamptz not null default now()
);
create index event_ceremonies_event_idx on public.event_ceremonies (event_id, starts_at);
create trigger event_ceremonies_limit before insert on public.event_ceremonies for each row execute function public.ariya_limit_rows(8);

create table public.registration_ceremonies (
  registration_id uuid not null references public.registrations (id) on delete cascade,
  ceremony_id uuid not null references public.event_ceremonies (id) on delete cascade,
  primary key (registration_id, ceremony_id)
);
create index registration_ceremonies_ceremony_idx on public.registration_ceremonies (ceremony_id);

create table public.ceremony_check_ins (
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  ceremony_id uuid not null references public.event_ceremonies (id) on delete cascade,
  checked_in_at timestamptz not null default now(),
  checked_in_by uuid references auth.users (id) on delete set null,
  checked_in_via uuid references public.gate_links (id) on delete set null,
  primary key (ticket_id, ceremony_id)
);
create index ceremony_check_ins_ceremony_idx on public.ceremony_check_ins (ceremony_id);

-- Members (staff included: they run the gate) read; owners and admins edit ceremonies. Choices and
-- check-ins are only ever written by the functions below.
alter table public.event_ceremonies enable row level security;
alter table public.registration_ceremonies enable row level security;
alter table public.ceremony_check_ins enable row level security;
create policy "members read ceremonies" on public.event_ceremonies
  for select to authenticated using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id)));
create policy "admins manage ceremonies" on public.event_ceremonies
  for all to authenticated using (public.is_event_admin(event_id)) with check (public.is_event_admin(event_id));
create policy "members read ceremony choices" on public.registration_ceremonies
  for select to authenticated using (exists (
    select 1 from public.registrations r join public.events e on e.id = r.event_id where r.id = registration_id and public.is_org_member(e.org_id)));
create policy "members read ceremony check-ins" on public.ceremony_check_ins
  for select to authenticated using (exists (
    select 1 from public.event_ceremonies c join public.events e on e.id = c.event_id where c.id = ceremony_id and public.is_org_member(e.org_id)));

-- With ceremonies, the event runs from the first to the end of the last (a ceremony with no end time
-- counts as 12 hours, the same rule that closes registration), so the registration window,
-- reminders and the dashboard keep using one start and end.
create function public.sync_event_times_from_ceremonies()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_event uuid := coalesce(new.event_id, old.event_id);
  v_start timestamptz;
  v_end timestamptz;
begin
  select min(starts_at), max(coalesce(ends_at, starts_at + interval '12 hours'))
    into v_start, v_end
    from public.event_ceremonies where event_id = v_event;
  if v_start is not null then
    update public.events set starts_at = v_start, ends_at = v_end where id = v_event;
  end if;
  return null;
end;
$$;
create trigger event_ceremonies_sync_times after insert or update or delete on public.event_ceremonies
  for each row execute function public.sync_event_times_from_ceremonies();

-- Guests already registered when a ceremony is added count as attending it, so a host who adds the
-- reception after RSVPs opened doesn't lock their existing guests out of it at the gate
create function public.enrol_existing_guests_in_ceremony()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.registration_ceremonies (registration_id, ceremony_id)
  select r.id, new.id from public.registrations r where r.event_id = new.event_id and r.status <> 'cancelled'
  on conflict do nothing;
  return null;
end;
$$;
create trigger event_ceremonies_enrol_existing after insert on public.event_ceremonies
  for each row execute function public.enrol_existing_guests_in_ceremony();

-- Which ceremonies must the gate choose between? Raises when the choice doesn't fit the event.
create function public.ceremony_for_event(p_event uuid, p_ceremony uuid)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_ceremony is null then
    if exists (select 1 from public.event_ceremonies where event_id = p_event) then
      raise exception 'CEREMONY_REQUIRED';
    end if;
  elsif not exists (select 1 from public.event_ceremonies where id = p_ceremony and event_id = p_event) then
    raise exception 'CEREMONY_INVALID';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Registration: guests choose ceremonies (none given = all of them, which is also what callers
-- from before this migration get)
-- ---------------------------------------------------------------------------
drop function public.create_registration(uuid, uuid, text, text, text, jsonb, bigint, bigint, text);
create function public.create_registration(
  p_event uuid,
  p_ticket_type uuid,
  p_full_name text,
  p_phone text,
  p_email text,
  p_answers jsonb,
  p_amount_kobo bigint,
  p_fee_kobo bigint,
  p_invitation text default null,
  p_ceremonies uuid[] default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_event public.events;
  v_type public.ticket_types;
  v_invite public.invitations;
  v_reg uuid;
  v_ticket public.tickets;
  v_existing uuid;
  v_ceremonies uuid[];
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

  if v_event.invite_only then
    if nullif(p_invitation, '') is null then
      raise exception 'INVITE_REQUIRED';
    end if;
    select * into v_invite from public.invitations where token = p_invitation and event_id = p_event;
    if not found or v_invite.revoked_at is not null then
      raise exception 'INVITE_INVALID';
    end if;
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

  if now() >= coalesce(v_event.ends_at, v_event.starts_at + interval '12 hours') then
    raise exception 'EVENT_ENDED';
  end if;

  -- The event's ceremonies the guest chose (all of them when none were named)
  select array_agg(c.id) into v_ceremonies from public.event_ceremonies c
   where c.event_id = p_event and (coalesce(cardinality(p_ceremonies), 0) = 0 or c.id = any(p_ceremonies));
  if coalesce(cardinality(p_ceremonies), 0) > 0
     and coalesce(cardinality(v_ceremonies), 0) <> (select count(distinct x) from unnest(p_ceremonies) x) then
    raise exception 'CEREMONY_INVALID';
  end if;

  if v_invite.id is not null then
    -- The guest the link was sent to registers first; the places after that are their plus-ones
    if v_invite.phone is not null and v_invite.phone <> p_phone and public.invitation_seats_taken(v_invite.id) = 0 then
      raise exception 'INVITE_PHONE';
    end if;
    if public.invitation_seats_taken(v_invite.id) >= v_invite.seats then
      raise exception 'INVITE_FULL';
    end if;
  end if;

  if v_event.capacity is not null and public.seats_taken(p_event) >= v_event.capacity then
    raise exception 'SOLD_OUT';
  end if;
  if v_type.quantity is not null and public.seats_taken(p_event, p_ticket_type) >= v_type.quantity then
    raise exception 'SOLD_OUT';
  end if;

  insert into public.registrations (event_id, ticket_type_id, full_name, phone, email, answers, amount_kobo, fee_kobo, invitation_id)
  values (p_event, p_ticket_type, p_full_name, p_phone, nullif(p_email, ''), coalesce(p_answers, '{}'::jsonb), p_amount_kobo, p_fee_kobo, v_invite.id)
  returning id into v_reg;

  if v_ceremonies is not null then
    insert into public.registration_ceremonies (registration_id, ceremony_id) select v_reg, unnest(v_ceremonies);
  end if;

  if v_type.price_kobo = 0 then
    v_ticket := public.confirm_registration(v_reg);
    return jsonb_build_object('registration_id', v_reg, 'status', 'confirmed', 'ticket_token', v_ticket.token, 'duplicate', false);
  end if;

  return jsonb_build_object('registration_id', v_reg, 'status', 'pending');
end;
$$;

-- ---------------------------------------------------------------------------
-- Check-in. Without ceremonies: the ticket's own check-in, as before. With ceremonies: the gate
-- says which ceremony it is scanning for; a guest is let in once per ceremony they chose, and the
-- ticket's own check-in time records the first ceremony they reached.
-- ---------------------------------------------------------------------------
create function public.check_in_ticket(p_event uuid, p_lookup text, p_ceremony uuid, p_user uuid, p_link uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_ticket public.tickets;
  v_reg public.registrations;
  v_at timestamptz;
  v_already boolean;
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
    select checked_in_at into v_at from public.ceremony_check_ins where ticket_id = v_ticket.id and ceremony_id = p_ceremony;
    v_already := v_at is not null;
    if not v_already then
      insert into public.ceremony_check_ins (ticket_id, ceremony_id, checked_in_by, checked_in_via)
      values (v_ticket.id, p_ceremony, p_user, p_link) returning checked_in_at into v_at;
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
    'answers', v_reg.answers
  );
end;
$$;

drop function public.check_in(uuid, text);
create function public.check_in(p_event uuid, p_lookup text, p_ceremony uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.events where id = p_event;
  if v_org is null or not public.is_org_member(v_org) then
    raise exception 'FORBIDDEN';
  end if;
  return public.check_in_ticket(p_event, p_lookup, p_ceremony, auth.uid(), null);
end;
$$;

drop function public.gate_check_in(text, text);
create function public.gate_check_in(p_token text, p_lookup text, p_ceremony uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_link record;
begin
  select * into v_link from public.gate_link_event(p_token);
  if not found then
    raise exception 'FORBIDDEN';
  end if;
  return public.check_in_ticket(v_link.event_id, p_lookup, p_ceremony, null, v_link.link_id);
end;
$$;

-- Offline guest list: with a ceremony, only the guests who chose it, and their check-in for it
drop function public.roster_json(uuid, boolean);
create function public.roster_json(p_event uuid, p_mask boolean, p_ceremony uuid default null)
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
           'checked_in_at', case when p_ceremony is null then t.checked_in_at else cc.checked_in_at end
         ) order by r.full_name), '[]'::jsonb)
    from public.tickets t
    join public.registrations r on r.id = t.registration_id
    join public.ticket_types tt on tt.id = r.ticket_type_id
    left join public.ceremony_check_ins cc on cc.ticket_id = t.id and cc.ceremony_id = p_ceremony
   where t.event_id = p_event and r.status = 'confirmed'
     and (p_ceremony is null or exists (select 1 from public.registration_ceremonies rc where rc.registration_id = r.id and rc.ceremony_id = p_ceremony));
$$;

-- Queued check-ins from a device. A ticket that didn't choose this ceremony is reported as NOT_FOUND.
drop function public.apply_check_ins(uuid, jsonb, uuid, uuid);
create function public.apply_check_ins(p_event uuid, p_items jsonb, p_user uuid, p_link uuid, p_ceremony uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_item jsonb;
  v_ticket public.tickets;
  v_at timestamptz;
  v_done timestamptz;
  v_results jsonb := '[]'::jsonb;
  v_status text;
begin
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'BAD_ITEMS';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'TOO_MANY_ITEMS';
  end if;
  perform public.ceremony_for_event(p_event, p_ceremony);

  for v_item in select * from jsonb_array_elements(p_items) loop
    -- Trust the device clock only within reason: never the future, never more than 2 days back
    begin
      v_at := (v_item ->> 'at')::timestamptz;
    exception when others then
      v_at := null;
    end;
    v_at := least(greatest(coalesce(v_at, now()), now() - interval '2 days'), now());
    v_done := null;

    select * into v_ticket from public.tickets
     where event_id = p_event
       and (token = (v_item ->> 'lookup') or code = upper(v_item ->> 'lookup'))
     for update;

    if not found then
      v_status := 'NOT_FOUND';
    elsif p_ceremony is null then
      if v_ticket.checked_in_at is not null then
        v_status := 'ALREADY';
      else
        update public.tickets set checked_in_at = v_at, checked_in_by = p_user, checked_in_via = p_link
         where id = v_ticket.id returning * into v_ticket;
        v_status := 'CHECKED_IN';
      end if;
      v_done := v_ticket.checked_in_at;
    elsif not exists (select 1 from public.registration_ceremonies where registration_id = v_ticket.registration_id and ceremony_id = p_ceremony) then
      v_status := 'NOT_FOUND';
    else
      select checked_in_at into v_done from public.ceremony_check_ins where ticket_id = v_ticket.id and ceremony_id = p_ceremony;
      if v_done is not null then
        v_status := 'ALREADY';
      else
        insert into public.ceremony_check_ins (ticket_id, ceremony_id, checked_in_at, checked_in_by, checked_in_via)
        values (v_ticket.id, p_ceremony, v_at, p_user, p_link) returning checked_in_at into v_done;
        update public.tickets set checked_in_at = v_at, checked_in_by = p_user, checked_in_via = p_link
         where id = v_ticket.id and checked_in_at is null;
        v_status := 'CHECKED_IN';
      end if;
    end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'lookup', v_item ->> 'lookup',
      'status', v_status,
      'code', v_ticket.code,
      'checked_in_at', v_done
    ));
  end loop;

  if p_link is not null then
    update public.gate_links set last_used_at = now() where id = p_link;
  end if;
  return v_results;
end;
$$;

drop function public.event_roster(uuid);
create function public.event_roster(p_event uuid, p_ceremony uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.events where id = p_event;
  if v_org is null or not public.is_org_member(v_org) then
    raise exception 'FORBIDDEN';
  end if;
  perform public.ceremony_for_event(p_event, p_ceremony);
  return public.roster_json(p_event, false, p_ceremony);
end;
$$;

drop function public.sync_check_ins(uuid, jsonb);
create function public.sync_check_ins(p_event uuid, p_items jsonb, p_ceremony uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
begin
  select org_id into v_org from public.events where id = p_event;
  if v_org is null or not public.is_org_member(v_org) then
    raise exception 'FORBIDDEN';
  end if;
  return public.apply_check_ins(p_event, p_items, auth.uid(), null, p_ceremony);
end;
$$;

drop function public.gate_roster(text);
create function public.gate_roster(p_token text, p_ceremony uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_link record;
begin
  select * into v_link from public.gate_link_event(p_token);
  if not found then
    raise exception 'FORBIDDEN';
  end if;
  perform public.ceremony_for_event(v_link.event_id, p_ceremony);
  return public.roster_json(v_link.event_id, true, p_ceremony);
end;
$$;

drop function public.gate_sync_check_ins(text, jsonb);
create function public.gate_sync_check_ins(p_token text, p_items jsonb, p_ceremony uuid default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_link record;
begin
  select * into v_link from public.gate_link_event(p_token);
  if not found then
    raise exception 'FORBIDDEN';
  end if;
  return public.apply_check_ins(v_link.event_id, p_items, null, v_link.link_id, p_ceremony);
end;
$$;

revoke execute on function public.sync_event_times_from_ceremonies() from public, anon, authenticated;
revoke execute on function public.enrol_existing_guests_in_ceremony() from public, anon, authenticated;
revoke execute on function public.ceremony_for_event(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.create_registration(uuid, uuid, text, text, text, jsonb, bigint, bigint, text, uuid[]) from public, anon, authenticated;
revoke execute on function public.check_in_ticket(uuid, text, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.check_in(uuid, text, uuid) from public, anon;
revoke execute on function public.gate_check_in(text, text, uuid) from public, anon, authenticated;
revoke execute on function public.roster_json(uuid, boolean, uuid) from public, anon, authenticated;
revoke execute on function public.apply_check_ins(uuid, jsonb, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_roster(uuid, uuid) from public, anon;
revoke execute on function public.sync_check_ins(uuid, jsonb, uuid) from public, anon;
revoke execute on function public.gate_roster(text, uuid) from public, anon, authenticated;
revoke execute on function public.gate_sync_check_ins(text, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.check_in(uuid, text, uuid), public.event_roster(uuid, uuid), public.sync_check_ins(uuid, jsonb, uuid) to authenticated;
grant execute on function
  public.create_registration(uuid, uuid, text, text, text, jsonb, bigint, bigint, text, uuid[]),
  public.check_in_ticket(uuid, text, uuid, uuid, uuid),
  public.gate_check_in(text, text, uuid),
  public.roster_json(uuid, boolean, uuid),
  public.apply_check_ins(uuid, jsonb, uuid, uuid, uuid),
  public.gate_roster(text, uuid),
  public.gate_sync_check_ins(text, jsonb, uuid),
  public.ceremony_for_event(uuid, uuid)
to service_role;
