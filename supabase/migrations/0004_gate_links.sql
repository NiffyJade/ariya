-- Gate links: a revocable link that lets someone without an account check guests in for ONE
-- event. Created by owners/admins, used from /gate/[token]. The token is a bearer secret, so
-- it expires after the event and can be revoked at any time.

create table public.gate_links (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  label text not null check (char_length(label) between 1 and 60),
  created_by uuid references auth.users (id) on delete set null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);
create index gate_links_event_idx on public.gate_links (event_id, created_at desc);

alter table public.tickets
  add column checked_in_via uuid references public.gate_links (id) on delete set null;

alter table public.gate_links enable row level security;

create policy "admins read gate links" on public.gate_links
  for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])));
-- Writes go through the functions below; no insert/update/delete policies.

-- Owners and admins create links; the link dies 24h after the event ends (or starts + 12h).
create function public.create_gate_link(p_event uuid, p_label text)
returns public.gate_links
language plpgsql security definer set search_path = ''
as $$
declare
  v_event public.events;
  v_link public.gate_links;
begin
  select * into v_event from public.events where id = p_event;
  if not found or not public.is_org_member(v_event.org_id, array['owner', 'admin']::public.member_role[]) then
    raise exception 'FORBIDDEN';
  end if;
  if v_event.status = 'cancelled' then
    raise exception 'EVENT_CANCELLED';
  end if;
  if coalesce(trim(p_label), '') = '' then
    raise exception 'LABEL_REQUIRED';
  end if;
  if (select count(*) from public.gate_links where event_id = p_event and revoked_at is null and expires_at > now()) >= 20 then
    raise exception 'TOO_MANY_LINKS';
  end if;
  insert into public.gate_links (event_id, label, created_by, expires_at)
  values (p_event, left(trim(p_label), 60), auth.uid(), coalesce(v_event.ends_at, v_event.starts_at + interval '12 hours') + interval '24 hours')
  returning * into v_link;
  return v_link;
end;
$$;

create function public.revoke_gate_link(p_link uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_org uuid;
begin
  select e.org_id into v_org from public.gate_links g join public.events e on e.id = g.event_id where g.id = p_link;
  if v_org is null or not public.is_org_member(v_org, array['owner', 'admin']::public.member_role[]) then
    raise exception 'FORBIDDEN';
  end if;
  update public.gate_links set revoked_at = coalesce(revoked_at, now()) where id = p_link;
end;
$$;

-- The server resolves a token to its event (null when revoked, expired or unknown).
create function public.gate_link_event(p_token text)
returns table (link_id uuid, event_id uuid, event_title text, label text)
language sql stable security definer set search_path = ''
as $$
  select g.id, e.id, e.title, g.label
    from public.gate_links g
    join public.events e on e.id = g.event_id
   where g.token = p_token and g.revoked_at is null and g.expires_at > now() and e.status <> 'cancelled';
$$;

-- Same result shape as check_in(), authorised by the link instead of a login.
create function public.gate_check_in(p_token text, p_lookup text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_link record;
  v_ticket public.tickets;
  v_reg public.registrations;
  v_already boolean;
begin
  select * into v_link from public.gate_link_event(p_token);
  if not found then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_ticket from public.tickets
   where event_id = v_link.event_id and (token = p_lookup or code = upper(p_lookup))
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'NOT_FOUND');
  end if;

  v_already := v_ticket.checked_in_at is not null;
  if not v_already then
    update public.tickets set checked_in_at = now(), checked_in_via = v_link.link_id where id = v_ticket.id
    returning * into v_ticket;
  end if;
  update public.gate_links set last_used_at = now() where id = v_link.link_id;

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

revoke execute on function public.create_gate_link(uuid, text) from public, anon;
revoke execute on function public.revoke_gate_link(uuid) from public, anon;
revoke execute on function public.gate_link_event(text) from public, anon, authenticated;
revoke execute on function public.gate_check_in(text, text) from public, anon, authenticated;
grant execute on function public.create_gate_link(uuid, text), public.revoke_gate_link(uuid) to authenticated;
grant execute on function public.gate_link_event(text), public.gate_check_in(text, text) to service_role;
