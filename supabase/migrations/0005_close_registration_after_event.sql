-- Registration closes when the event ends (or 12 hours after it starts, if no end time was
-- set). Until then late arrivals can still register. Guests who already hold a ticket still
-- get it back. Found by a browser test whose hard-coded event date had slipped into the past.

create or replace function public.create_registration(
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

  if now() >= coalesce(v_event.ends_at, v_event.starts_at + interval '12 hours') then
    raise exception 'EVENT_ENDED';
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
