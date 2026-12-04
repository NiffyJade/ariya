-- Follow-ups to ceremonies:
--   1. An invitation can cover only some ceremonies (a family friend invited to the reception only).
--   2. Message blasts can target one ceremony's guests.
--   3. The gate can let a guest in to a ceremony they didn't choose ("Let in anyway"), online or
--      offline, and records that it was an override.

-- 1. Invitations limited to some ceremonies (null = all of the event's ceremonies)
alter table public.invitations add column ceremony_ids uuid[];

-- 3. Overrides are recorded
alter table public.ceremony_check_ins add column override boolean not null default false;

-- A removed ceremony drops out of every invitation that named it
create function public.forget_ceremony_in_invitations()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.invitations set ceremony_ids = array_remove(ceremony_ids, old.id)
   where event_id = old.event_id and old.id = any(ceremony_ids);
  return null;
end;
$$;
create trigger event_ceremonies_forget_in_invitations after delete on public.event_ceremonies
  for each row execute function public.forget_ceremony_in_invitations();

-- Existing guests are counted in for a new ceremony, except those whose invitation names its ceremonies
create or replace function public.enrol_existing_guests_in_ceremony()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.registration_ceremonies (registration_id, ceremony_id)
  select r.id, new.id
    from public.registrations r
    left join public.invitations i on i.id = r.invitation_id
   where r.event_id = new.event_id and r.status <> 'cancelled' and i.ceremony_ids is null
  on conflict do nothing;
  return null;
end;
$$;

-- Registration: an invitation that names ceremonies only lets its guests choose from those
create or replace function public.create_registration(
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
  v_allowed uuid[];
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

  -- Ceremonies the invitation covers, when it names some
  if v_invite.ceremony_ids is not null and exists (select 1 from public.event_ceremonies where event_id = p_event) then
    select array_agg(c.id) into v_allowed from public.event_ceremonies c where c.event_id = p_event and c.id = any(v_invite.ceremony_ids);
    if v_allowed is null then
      raise exception 'INVITE_NO_CEREMONIES';
    end if;
  end if;

  -- The event's ceremonies the guest chose (all they may attend, when none were named)
  select array_agg(c.id) into v_ceremonies from public.event_ceremonies c
   where c.event_id = p_event
     and (coalesce(cardinality(p_ceremonies), 0) = 0 or c.id = any(p_ceremonies))
     and (v_allowed is null or c.id = any(v_allowed));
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

-- Check-in, with "let in anyway": the guest is added to the ceremony and the check-in marked as an override
drop function public.check_in_ticket(uuid, text, uuid, uuid, uuid);
create function public.check_in_ticket(p_event uuid, p_lookup text, p_ceremony uuid, p_user uuid, p_link uuid, p_force boolean default false)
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
    'answers', v_reg.answers
  );
end;
$$;

drop function public.check_in(uuid, text, uuid);
create function public.check_in(p_event uuid, p_lookup text, p_ceremony uuid default null, p_force boolean default false)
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
  return public.check_in_ticket(p_event, p_lookup, p_ceremony, auth.uid(), null, p_force);
end;
$$;

drop function public.gate_check_in(text, text, uuid);
create function public.gate_check_in(p_token text, p_lookup text, p_ceremony uuid default null, p_force boolean default false)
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
  return public.check_in_ticket(v_link.event_id, p_lookup, p_ceremony, null, v_link.link_id, p_force);
end;
$$;

-- Offline guest list for a ceremony: every confirmed guest, marked with whether they chose it, so a
-- device with no signal can still say "not for this ceremony" and let someone in anyway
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
               join public.event_ceremonies c on c.id = rc.ceremony_id where rc.registration_id = r.id), '[]'::jsonb)
         ) order by r.full_name), '[]'::jsonb)
    from public.tickets t
    join public.registrations r on r.id = t.registration_id
    join public.ticket_types tt on tt.id = r.ticket_type_id
    left join public.ceremony_check_ins cc on cc.ticket_id = t.id and cc.ceremony_id = p_ceremony
   where t.event_id = p_event and r.status = 'confirmed';
$$;

-- Queued check-ins. Items: [{"lookup", "at", "force"?}]. With "force", a guest who didn't choose the
-- ceremony is added to it and checked in (an override made at the gate, possibly offline).
create or replace function public.apply_check_ins(p_event uuid, p_items jsonb, p_user uuid, p_link uuid, p_ceremony uuid default null)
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
  v_chose boolean;
  v_force boolean;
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
    v_force := coalesce((v_item ->> 'force')::boolean, false);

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
    else
      v_chose := exists (select 1 from public.registration_ceremonies where registration_id = v_ticket.registration_id and ceremony_id = p_ceremony);
      if not v_chose and not v_force then
        v_status := 'NOT_FOUND';
      else
        if not v_chose then
          insert into public.registration_ceremonies (registration_id, ceremony_id) values (v_ticket.registration_id, p_ceremony);
        end if;
        select checked_in_at into v_done from public.ceremony_check_ins where ticket_id = v_ticket.id and ceremony_id = p_ceremony;
        if v_done is not null then
          v_status := 'ALREADY';
        else
          insert into public.ceremony_check_ins (ticket_id, ceremony_id, checked_in_at, checked_in_by, checked_in_via, override)
          values (v_ticket.id, p_ceremony, v_at, p_user, p_link, not v_chose) returning checked_in_at into v_done;
          update public.tickets set checked_in_at = v_at, checked_in_by = p_user, checked_in_via = p_link
           where id = v_ticket.id and checked_in_at is null;
          v_status := 'CHECKED_IN';
        end if;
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

-- 2. Blasts: an optional ceremony narrows the audience to guests who chose it; "checked in" and
-- "not checked in" then mean at that ceremony
create or replace function public.blast_recipients(p_event uuid, p_channel text, p_segment jsonb)
returns table (registration_id uuid, full_name text, phone text, email text)
language sql stable security definer set search_path = ''
as $$
  select distinct on (case when p_channel = 'sms' then r.phone else lower(r.email) end)
         r.id, r.full_name, r.phone, r.email
    from public.registrations r
    left join public.tickets t on t.registration_id = r.id
    left join public.ceremony_check_ins cc on cc.ticket_id = t.id and cc.ceremony_id = (p_segment ->> 'ceremony_id')::uuid
   where r.event_id = p_event
     and case coalesce(p_segment ->> 'status', 'confirmed')
           when 'confirmed' then r.status = 'confirmed'
           when 'checked_in' then r.status = 'confirmed' and (case when p_segment ->> 'ceremony_id' is null then t.checked_in_at else cc.checked_in_at end) is not null
           when 'not_checked_in' then r.status = 'confirmed' and (case when p_segment ->> 'ceremony_id' is null then t.checked_in_at else cc.checked_in_at end) is null
           when 'pending' then r.status = 'pending'
           else false
         end
     and (p_segment ->> 'ticket_type_id' is null or r.ticket_type_id = (p_segment ->> 'ticket_type_id')::uuid)
     and (p_segment -> 'answer' is null or r.answers ->> (p_segment -> 'answer' ->> 'label') = p_segment -> 'answer' ->> 'value')
     and (p_segment ->> 'ceremony_id' is null or exists (
           select 1 from public.registration_ceremonies rc where rc.registration_id = r.id and rc.ceremony_id = (p_segment ->> 'ceremony_id')::uuid))
     and (p_channel = 'sms' or r.email is not null)
   order by case when p_channel = 'sms' then r.phone else lower(r.email) end, r.created_at;
$$;

revoke execute on function public.forget_ceremony_in_invitations() from public, anon, authenticated;
revoke execute on function public.check_in_ticket(uuid, text, uuid, uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function public.check_in(uuid, text, uuid, boolean) from public, anon;
revoke execute on function public.gate_check_in(text, text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.check_in(uuid, text, uuid, boolean) to authenticated;
grant execute on function public.check_in_ticket(uuid, text, uuid, uuid, uuid, boolean), public.gate_check_in(text, text, uuid, boolean) to service_role;
