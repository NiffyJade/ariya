-- Invite-only events. The host adds each guest (a name, optionally the phone number the invitation
-- goes to, and how many people it covers: the guest plus any plus-ones) and sends them a personal
-- link. When an event is invite only, registration needs a valid, unrevoked link, the first person
-- to register on a link must use the phone number it was sent to (when the host gave one), and a
-- link never registers more people than it covers. Guests who already hold a ticket still get it back.

alter table public.events add column invite_only boolean not null default false;

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  token text not null unique default encode(extensions.gen_random_bytes(12), 'hex'),
  name text not null check (char_length(trim(name)) between 1 and 120),
  phone text check (phone is null or phone ~ '^\+[1-9][0-9]{7,14}$'),
  seats integer not null default 1 check (seats between 1 and 10),
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index invitations_event_idx on public.invitations (event_id, created_at desc);
create trigger invitations_limit before insert on public.invitations for each row execute function public.ariya_limit_rows(2000);

alter table public.registrations add column invitation_id uuid references public.invitations (id) on delete set null;
create index registrations_invitation_idx on public.registrations (invitation_id) where invitation_id is not null;

-- Owners and admins only. Staff run the gate from tickets; they never need the invitation list.
alter table public.invitations enable row level security;
create policy "admins manage invitations" on public.invitations
  for all to authenticated using (public.is_event_admin(event_id)) with check (public.is_event_admin(event_id));

-- An invite-only event's details (venue, address) stay out of the public API. Members still read
-- it through "members read events"; the public pages use the service role and show only what an
-- uninvited visitor may see.
drop policy "public reads published events" on public.events;
create policy "public reads published events" on public.events
  for select to anon, authenticated using (status = 'published' and not invite_only);

-- Places an invitation has used: confirmed registrations, plus checkouts still in progress
-- (the same 30-minute hold as seats_taken)
create function public.invitation_seats_taken(p_invitation uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::int from public.registrations r
   where r.invitation_id = p_invitation
     and (r.status = 'confirmed' or (r.status = 'pending' and r.created_at > now() - interval '30 minutes'));
$$;

drop function public.create_registration(uuid, uuid, text, text, text, jsonb, bigint, bigint);
create function public.create_registration(
  p_event uuid,
  p_ticket_type uuid,
  p_full_name text,
  p_phone text,
  p_email text,
  p_answers jsonb,
  p_amount_kobo bigint,
  p_fee_kobo bigint,
  p_invitation text default null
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

  if v_type.price_kobo = 0 then
    v_ticket := public.confirm_registration(v_reg);
    return jsonb_build_object('registration_id', v_reg, 'status', 'confirmed', 'ticket_token', v_ticket.token, 'duplicate', false);
  end if;

  return jsonb_build_object('registration_id', v_reg, 'status', 'pending');
end;
$$;

revoke execute on function public.create_registration(uuid, uuid, text, text, text, jsonb, bigint, bigint, text) from public, anon, authenticated;
revoke execute on function public.invitation_seats_taken(uuid) from public, anon, authenticated;
grant execute on function
  public.create_registration(uuid, uuid, text, text, text, jsonb, bigint, bigint, text),
  public.invitation_seats_taken(uuid)
to service_role;
