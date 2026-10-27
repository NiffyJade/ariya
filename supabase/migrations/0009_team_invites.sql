-- Team invites: owners and admins invite people to a workspace with a link (no email service needed).
-- A link is single-use, expires after 7 days, can be revoked, and can optionally be locked to one
-- email address. Owners may invite admins or staff; admins may invite staff only.
-- All writes to organization_members go through the functions below.

create table public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  token text not null unique default encode(extensions.gen_random_bytes(18), 'hex'),
  role public.member_role not null check (role in ('admin', 'staff')),
  label text not null default '' check (char_length(label) <= 80),
  email text check (email is null or email = lower(email) and char_length(email) <= 120), -- when set, only this account can accept
  created_by uuid references auth.users (id) on delete set null,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_by uuid references auth.users (id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index workspace_invites_org_idx on public.workspace_invites (org_id, created_at desc);

alter table public.workspace_invites enable row level security;
create policy "admins read invites" on public.workspace_invites
  for select to authenticated
  using (public.is_org_member(org_id, array['owner', 'admin']::public.member_role[]));
-- no write policies: invites are created, revoked and accepted through the functions below

-- What roles may `caller` hand out?
create function public.can_grant_role(p_org uuid, p_role public.member_role)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    when p_role = 'staff' then public.is_org_member(p_org, array['owner', 'admin']::public.member_role[])
    when p_role = 'admin' then public.is_org_member(p_org, array['owner']::public.member_role[])
    else false
  end;
$$;

create function public.create_invite(p_org uuid, p_role public.member_role, p_label text, p_email text)
returns public.workspace_invites
language plpgsql security definer set search_path = ''
as $$
declare
  v_invite public.workspace_invites;
  v_email text := nullif(lower(trim(coalesce(p_email, ''))), '');
begin
  if auth.uid() is null or not public.can_grant_role(p_org, p_role) then
    raise exception 'FORBIDDEN';
  end if;
  if v_email is not null and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'EMAIL_INVALID';
  end if;
  perform pg_advisory_xact_lock(hashtext('team:' || p_org::text));
  if (select count(*) from public.workspace_invites where org_id = p_org and accepted_at is null and revoked_at is null and expires_at > now()) >= 20 then
    raise exception 'TOO_MANY_INVITES';
  end if;
  if (select count(*) from public.organization_members where org_id = p_org) >= 50 then
    raise exception 'TEAM_FULL';
  end if;
  insert into public.workspace_invites (org_id, role, label, email, created_by)
  values (p_org, p_role, left(trim(coalesce(p_label, '')), 80), v_email, auth.uid())
  returning * into v_invite;
  return v_invite;
end;
$$;

create function public.revoke_invite(p_invite uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_invite public.workspace_invites;
begin
  select * into v_invite from public.workspace_invites where id = p_invite;
  if not found or not public.can_grant_role(v_invite.org_id, v_invite.role) then
    raise exception 'FORBIDDEN';
  end if;
  update public.workspace_invites set revoked_at = coalesce(revoked_at, now()) where id = p_invite and accepted_at is null;
end;
$$;

-- For the public /invite/[token] page (server only). Says what the link is for without
-- revealing anything about the people already in the workspace.
create function public.invite_info(p_token text)
returns table (org_id uuid, org_name text, role public.member_role, label text, email_locked boolean, status text)
language sql stable security definer set search_path = ''
as $$
  select i.org_id, o.name, i.role, i.label, i.email is not null,
         case when i.accepted_at is not null then 'used'
              when i.revoked_at is not null then 'revoked'
              when i.expires_at <= now() then 'expired'
              else 'valid' end
    from public.workspace_invites i join public.organizations o on o.id = i.org_id
   where i.token = p_token;
$$;

-- The signed-in user joins. Idempotent for people who are already members (the invite isn't spent).
create function public.accept_invite(p_token text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_invite public.workspace_invites;
  v_email text;
begin
  if auth.uid() is null then
    raise exception 'FORBIDDEN';
  end if;
  select * into v_invite from public.workspace_invites where token = p_token for update;
  if not found or v_invite.accepted_at is not null or v_invite.revoked_at is not null or v_invite.expires_at <= now() then
    raise exception 'INVITE_INVALID';
  end if;
  if v_invite.email is not null then
    select lower(email) into v_email from auth.users where id = auth.uid();
    if v_email is distinct from v_invite.email then
      raise exception 'EMAIL_MISMATCH';
    end if;
  end if;
  if exists (select 1 from public.organization_members where org_id = v_invite.org_id and user_id = auth.uid()) then
    return jsonb_build_object('org_id', v_invite.org_id, 'already_member', true);
  end if;
  if (select count(*) from public.organization_members where org_id = v_invite.org_id) >= 50 then
    raise exception 'TEAM_FULL';
  end if;
  insert into public.organization_members (org_id, user_id, role) values (v_invite.org_id, auth.uid(), v_invite.role);
  update public.workspace_invites set accepted_by = auth.uid(), accepted_at = now() where id = v_invite.id;
  return jsonb_build_object('org_id', v_invite.org_id, 'role', v_invite.role, 'already_member', false);
end;
$$;

-- Members with their emails, for the team page (owners and admins)
create function public.workspace_members(p_org uuid)
returns table (user_id uuid, email text, full_name text, role public.member_role, joined_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_org_member(p_org, array['owner', 'admin']::public.member_role[]) then
    raise exception 'FORBIDDEN';
  end if;
  return query
    select m.user_id, u.email::text, coalesce(nullif(u.raw_user_meta_data ->> 'full_name', ''), split_part(u.email, '@', 1)), m.role, m.created_at
      from public.organization_members m join auth.users u on u.id = m.user_id
     where m.org_id = p_org
     order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end, m.created_at;
end;
$$;

-- Owners remove anyone but themselves; admins remove staff only. Nobody removes the owner.
create function public.remove_member(p_org uuid, p_user uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_role public.member_role;
begin
  select role into v_role from public.organization_members where org_id = p_org and user_id = p_user;
  if v_role is null then
    raise exception 'NOT_A_MEMBER';
  end if;
  if v_role = 'owner' or p_user = auth.uid() or not public.can_grant_role(p_org, v_role) then
    raise exception 'FORBIDDEN';
  end if;
  delete from public.organization_members where org_id = p_org and user_id = p_user;
end;
$$;

create function public.set_member_role(p_org uuid, p_user uuid, p_role public.member_role)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_role public.member_role;
begin
  if p_role not in ('admin', 'staff') or not public.is_org_member(p_org, array['owner']::public.member_role[]) then
    raise exception 'FORBIDDEN';
  end if;
  select role into v_role from public.organization_members where org_id = p_org and user_id = p_user;
  if v_role is null then
    raise exception 'NOT_A_MEMBER';
  end if;
  if v_role = 'owner' then
    raise exception 'FORBIDDEN';
  end if;
  update public.organization_members set role = p_role where org_id = p_org and user_id = p_user;
end;
$$;

-- Anyone can leave a workspace they don't own
create function public.leave_workspace(p_org uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_role public.member_role;
begin
  select role into v_role from public.organization_members where org_id = p_org and user_id = auth.uid();
  if v_role is null then
    raise exception 'NOT_A_MEMBER';
  end if;
  if v_role = 'owner' then
    raise exception 'OWNER_CANNOT_LEAVE';
  end if;
  delete from public.organization_members where org_id = p_org and user_id = auth.uid();
end;
$$;

revoke execute on function public.can_grant_role(uuid, public.member_role) from public, anon;
revoke execute on function public.create_invite(uuid, public.member_role, text, text) from public, anon;
revoke execute on function public.revoke_invite(uuid) from public, anon;
revoke execute on function public.invite_info(text) from public, anon, authenticated;
revoke execute on function public.accept_invite(text) from public, anon;
revoke execute on function public.workspace_members(uuid) from public, anon;
revoke execute on function public.remove_member(uuid, uuid) from public, anon;
revoke execute on function public.set_member_role(uuid, uuid, public.member_role) from public, anon;
revoke execute on function public.leave_workspace(uuid) from public, anon;
grant execute on function
  public.can_grant_role(uuid, public.member_role),
  public.create_invite(uuid, public.member_role, text, text),
  public.revoke_invite(uuid),
  public.accept_invite(text),
  public.workspace_members(uuid),
  public.remove_member(uuid, uuid),
  public.set_member_role(uuid, uuid, public.member_role),
  public.leave_workspace(uuid)
to authenticated;
grant execute on function public.invite_info(text) to service_role;

-- ---------------------------------------------------------------------------
-- Staff run the gate. Now that people can be invited into that role, keep payment, credit and
-- message-history records away from them (the earlier "any member" policies were written when the
-- only member was the owner). Staff still read guests, tickets and tasks.
-- ---------------------------------------------------------------------------
drop policy "members read payments" on public.payments;
drop policy "members read credit payments" on public.payments;
create policy "admins read ticket payments" on public.payments
  for select to authenticated
  using (
    purpose = 'ticket' and exists (
      select 1 from public.registrations r join public.events e on e.id = r.event_id
       where r.id = registration_id and public.is_org_member(e.org_id, array['owner', 'admin']::public.member_role[])
    )
  );
create policy "admins read credit payments" on public.payments
  for select to authenticated
  using (purpose = 'credits' and public.is_org_member(org_id, array['owner', 'admin']::public.member_role[]));

drop policy "members read ledger" on public.credit_ledger;
create policy "admins read ledger" on public.credit_ledger
  for select to authenticated using (public.is_org_member(org_id, array['owner', 'admin']::public.member_role[]));

drop policy "members read blasts" on public.blasts;
create policy "admins read blasts" on public.blasts
  for select to authenticated using (public.is_org_member(org_id, array['owner', 'admin']::public.member_role[]));

create or replace function public.my_credit_balance(p_org uuid)
returns integer
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_org_member(p_org, array['owner', 'admin']::public.member_role[]) then
    raise exception 'FORBIDDEN';
  end if;
  return public.credit_balance(p_org);
end;
$$;
