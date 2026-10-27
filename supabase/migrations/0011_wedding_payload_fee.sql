-- n8n needs the fee to tell the couple what they actually receive (amount paid minus the fee).
-- Only our own functions are replaced; grants carry over with create or replace.

create or replace function public.aso_ebi_payload(p_order uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'order', jsonb_build_object('id', o.id, 'option_name', o.option_name, 'quantity', o.quantity, 'amount_kobo', o.amount_kobo, 'fee_kobo', o.fee_kobo, 'note', o.note, 'receipt_token', o.receipt_token),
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

create or replace function public.gift_payload(p_gift uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'gift', jsonb_build_object('id', g.id, 'amount_kobo', g.amount_kobo, 'fee_kobo', g.fee_kobo, 'message', g.message, 'show_message', g.show_message, 'anonymous', g.anonymous, 'receipt_token', g.receipt_token),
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
