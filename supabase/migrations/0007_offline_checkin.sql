-- Offline check-in: a gate device downloads the event's guest list while it has signal, keeps
-- checking guests in locally when it doesn't, and syncs the queued check-ins later.
-- Both entry points (organizer login, gate link) share the same internal functions.

-- One entry per confirmed ticket. Gate devices get masked phone numbers.
create function public.roster_json(p_event uuid, p_mask boolean)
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
           'checked_in_at', t.checked_in_at
         ) order by r.full_name), '[]'::jsonb)
    from public.tickets t
    join public.registrations r on r.id = t.registration_id
    join public.ticket_types tt on tt.id = r.ticket_type_id
   where t.event_id = p_event and r.status = 'confirmed';
$$;

-- Applies queued check-ins. Items: [{"lookup": "<token or code>", "at": "<when it was scanned>"}].
-- The first check-in wins: a ticket already checked in (at any gate) is left alone and reported.
create function public.apply_check_ins(p_event uuid, p_items jsonb, p_user uuid, p_link uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_item jsonb;
  v_ticket public.tickets;
  v_at timestamptz;
  v_results jsonb := '[]'::jsonb;
  v_status text;
begin
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'BAD_ITEMS';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'TOO_MANY_ITEMS';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    -- Trust the device clock only within reason: never the future, never more than 2 days back
    begin
      v_at := (v_item ->> 'at')::timestamptz;
    exception when others then
      v_at := null;
    end;
    v_at := least(greatest(coalesce(v_at, now()), now() - interval '2 days'), now());

    select * into v_ticket from public.tickets
     where event_id = p_event
       and (token = (v_item ->> 'lookup') or code = upper(v_item ->> 'lookup'))
     for update;

    if not found then
      v_status := 'NOT_FOUND';
    elsif v_ticket.checked_in_at is not null then
      v_status := 'ALREADY';
    else
      update public.tickets
         set checked_in_at = v_at, checked_in_by = p_user, checked_in_via = p_link
       where id = v_ticket.id
      returning * into v_ticket;
      v_status := 'CHECKED_IN';
    end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'lookup', v_item ->> 'lookup',
      'status', v_status,
      'code', v_ticket.code,
      'checked_in_at', v_ticket.checked_in_at
    ));
  end loop;

  if p_link is not null then
    update public.gate_links set last_used_at = now() where id = p_link;
  end if;
  return v_results;
end;
$$;

-- Organizer login (any member of the workspace, including staff)
create function public.event_roster(p_event uuid)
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
  return public.roster_json(p_event, false);
end;
$$;

create function public.sync_check_ins(p_event uuid, p_items jsonb)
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
  return public.apply_check_ins(p_event, p_items, auth.uid(), null);
end;
$$;

-- Gate link (server only, called with the service role from /gate/[token])
create function public.gate_roster(p_token text)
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
  return public.roster_json(v_link.event_id, true);
end;
$$;

create function public.gate_sync_check_ins(p_token text, p_items jsonb)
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
  return public.apply_check_ins(v_link.event_id, p_items, null, v_link.link_id);
end;
$$;

revoke execute on function public.roster_json(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.apply_check_ins(uuid, jsonb, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.event_roster(uuid) from public, anon;
revoke execute on function public.sync_check_ins(uuid, jsonb) from public, anon;
revoke execute on function public.gate_roster(text) from public, anon, authenticated;
revoke execute on function public.gate_sync_check_ins(text, jsonb) from public, anon, authenticated;
grant execute on function public.event_roster(uuid), public.sync_check_ins(uuid, jsonb) to authenticated;
grant execute on function public.gate_roster(text), public.gate_sync_check_ins(text, jsonb), public.roster_json(uuid, boolean), public.apply_check_ins(uuid, jsonb, uuid, uuid) to service_role;
