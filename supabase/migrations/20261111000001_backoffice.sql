-- The backoffice (/admin): the platform's own staff onboard a company and look after it. They
-- are the emails in ADMIN_EMAILS, checked by the web server, which then works with the service
-- role. Nothing here is granted to signed-in users, so a company's owner can't reach any of it.
--
-- Changes made from the backoffice go through the functions below so the audit log names who
-- made them ("admin:<email>") instead of "system".

-- ── Suspended companies ───────────────────────────────────────────────────────
-- Members can read it (the dashboard tells them why they're locked out); only the service role
-- writes it, because the column isn't in the update grant on orgs.
alter table public.orgs add column suspended_at timestamptz;

-- ── What the platform keeps about a company, which the company never sees ─────
-- Outside the API schema, like the staff PINs: it's read and written only through the admin_*
-- functions below.
create table private.org_backoffice (
  org_id uuid primary key references public.orgs (id) on delete cascade,
  contact_phone text,
  notes text,
  labels_delivered_at timestamptz, -- the printed QR labels reached the yard
  setup_fee_paid_at timestamptz,
  created_by text,                 -- 'admin:<email>' when onboarded from the backoffice
  updated_at timestamptz not null default now()
);

alter table private.org_backoffice enable row level security;
revoke all on private.org_backoffice from public, anon, authenticated;

-- ── Helpers ───────────────────────────────────────────────────────────────────
create function private.set_admin_actor(p_actor text) returns void
language plpgsql set search_path = '' as $$
begin
  if p_actor is null or p_actor !~ '^admin:.+' then
    raise exception 'p_actor must be admin:<email>' using errcode = '22023';
  end if;
  perform set_config('bitacora.actor', p_actor, true);
end $$;

create function private.check_org_settings(p_plan text, p_timezone text, p_fuel_unit text) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (select 1 from public.plans where id = p_plan) then
    raise exception 'unknown plan %', p_plan using errcode = '22023', hint = 'admin_plan';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'unknown time zone %', p_timezone using errcode = '22023', hint = 'admin_timezone';
  end if;
  if p_fuel_unit not in ('l', 'gal') then
    raise exception 'unknown fuel unit %', p_fuel_unit using errcode = '22023';
  end if;
end $$;

-- ── Onboarding ────────────────────────────────────────────────────────────────
-- Like public.create_org(), but for someone else: the owner is an account the server found or
-- just invited, and the plan, time zone and fuel unit are set from the start.
create function public.admin_create_org(
  p_actor text,
  p_name text,
  p_owner uuid,
  p_owner_name text,
  p_plan text,
  p_timezone text,
  p_fuel_unit text,
  p_policies jsonb default '[]',
  p_contact_phone text default null,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  new_org uuid;
  p jsonb;
  policy uuid;
  version uuid;
begin
  perform private.set_admin_actor(p_actor);
  perform private.check_org_settings(p_plan, p_timezone, p_fuel_unit);
  if jsonb_typeof(p_policies) <> 'array' then
    raise exception 'p_policies must be an array' using errcode = '22023';
  end if;

  insert into public.orgs (name, plan_id, timezone, fuel_unit)
    values (trim(p_name), p_plan, p_timezone, p_fuel_unit)
    returning id into new_org;
  insert into public.org_members (org_id, user_id, role, display_name)
    values (new_org, p_owner, 'owner', nullif(trim(p_owner_name), ''));
  perform private.seed_sv_holidays(new_org);

  -- Same as create_org().
  for p in select * from jsonb_array_elements(p_policies) loop
    insert into public.billing_policies (org_id, name, is_preset, preset_id)
      values (new_org, p ->> 'name', p ? 'preset_id', p ->> 'preset_id')
      returning id into policy;
    insert into public.billing_policy_versions (org_id, policy_id, version, config)
      values (new_org, policy, 1, p -> 'config')
      returning id into version;
    update public.billing_policies set current_version_id = version where id = policy;
    if (p ->> 'is_default')::boolean then
      update public.orgs set default_policy_id = policy where id = new_org;
    end if;
  end loop;

  insert into private.org_backoffice (org_id, contact_phone, notes, created_by)
    values (new_org, nullif(trim(p_contact_phone), ''), nullif(trim(p_notes), ''), p_actor);

  return new_org;
end $$;

-- ── Managing ──────────────────────────────────────────────────────────────────
-- Moving to a smaller plan is allowed while the company is over its limits: the limits stop new
-- machines and members, they don't remove anything.
create function public.admin_update_org(
  p_actor text, p_org uuid, p_name text, p_plan text, p_timezone text, p_fuel_unit text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.set_admin_actor(p_actor);
  perform private.check_org_settings(p_plan, p_timezone, p_fuel_unit);
  update public.orgs
    set name = trim(p_name), plan_id = p_plan, timezone = p_timezone, fuel_unit = p_fuel_unit
    where id = p_org;
  if not found then
    raise exception 'org not found' using errcode = 'P0002';
  end if;
end $$;

create function public.admin_set_org_suspended(p_actor text, p_org uuid, p_suspended boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.set_admin_actor(p_actor);
  update public.orgs
    set suspended_at = case when p_suspended then coalesce(suspended_at, now()) end
    where id = p_org;
  if not found then
    raise exception 'org not found' using errcode = 'P0002';
  end if;
end $$;

-- The plan's user limit and the last-owner rule still apply (their triggers run).
create function public.admin_add_member(
  p_actor text, p_org uuid, p_user uuid, p_role public.member_role, p_display_name text
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.set_admin_actor(p_actor);
  insert into public.org_members (org_id, user_id, role, display_name)
    values (p_org, p_user, p_role, nullif(trim(p_display_name), ''));
end $$;

create function public.admin_remove_member(p_actor text, p_org uuid, p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.set_admin_actor(p_actor);
  delete from public.org_members where org_id = p_org and user_id = p_user;
  if not found then
    raise exception 'member not found' using errcode = 'P0002';
  end if;
end $$;

-- The contact and notes only the backoffice sees.
create function public.admin_save_notes(p_actor text, p_org uuid, p_contact_phone text, p_notes text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.set_admin_actor(p_actor);
  insert into private.org_backoffice (org_id, contact_phone, notes)
    values (p_org, nullif(trim(p_contact_phone), ''), nullif(trim(p_notes), ''))
  on conflict (org_id) do update
    set contact_phone = excluded.contact_phone, notes = excluded.notes, updated_at = now();
end $$;

-- Ticks or unticks a setup step that's done by hand: 'labels' or 'setup_fee'.
create function public.admin_set_milestone(p_actor text, p_org uuid, p_step text, p_done boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  at timestamptz := case when p_done then now() end;
begin
  perform private.set_admin_actor(p_actor);
  if p_step not in ('labels', 'setup_fee') then
    raise exception 'unknown step %', p_step using errcode = '22023';
  end if;
  insert into private.org_backoffice (org_id) values (p_org) on conflict (org_id) do nothing;
  update private.org_backoffice
    set labels_delivered_at = case when p_step = 'labels' then at else labels_delivered_at end,
        setup_fee_paid_at = case when p_step = 'setup_fee' then at else setup_fee_paid_at end,
        updated_at = now()
    where org_id = p_org;
end $$;

-- ── Reading ───────────────────────────────────────────────────────────────────
create function public.admin_org_backoffice(p_org uuid)
returns table (
  contact_phone text,
  notes text,
  labels_delivered_at timestamptz,
  setup_fee_paid_at timestamptz,
  created_by text
)
language sql stable security definer set search_path = '' as $$
  select b.contact_phone, b.notes, b.labels_delivered_at, b.setup_fee_paid_at, b.created_by
  from private.org_backoffice b where b.org_id = p_org;
$$;

-- One row per company with what the client list and the setup checklist need.
create function public.admin_org_stats()
returns table (
  org_id uuid,
  active_machines bigint,
  members bigint,
  owners_signed_in bigint,
  contracts bigint,
  field_reports bigint,
  last_activity_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select
    o.id,
    (select count(*) from public.machines m where m.org_id = o.id and m.status <> 'retired'),
    (select count(*) from public.org_members m where m.org_id = o.id),
    (select count(*) from public.org_members m join auth.users u on u.id = m.user_id
      where m.org_id = o.id and m.role = 'owner' and u.last_sign_in_at is not null),
    (select count(*) from public.contracts c where c.org_id = o.id),
    (select count(*) from public.usage_readings r where r.org_id = o.id)
      + (select count(*) from public.downtime_events d where d.org_id = o.id),
    -- Something a person did, not a scheduled job, an agent or the backoffice.
    (select max(a.at) from public.audit_log a where a.org_id = o.id and a.actor like 'user:%')
  from public.orgs o;
$$;

-- A company's people, with the email and sign-in state the members table doesn't have.
create function public.admin_org_members(p_org uuid)
returns table (
  user_id uuid,
  email text,
  role public.member_role,
  display_name text,
  added_at timestamptz,
  last_sign_in_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  select m.user_id, u.email::text, m.role, m.display_name, m.created_at, u.last_sign_in_at
  from public.org_members m join auth.users u on u.id = m.user_id
  where m.org_id = p_org
  order by m.created_at;
$$;

-- ── Service role only ─────────────────────────────────────────────────────────
do $$
declare f text;
begin
  foreach f in array array[
    'public.admin_create_org(text, text, uuid, text, text, text, text, jsonb, text, text)',
    'public.admin_update_org(text, uuid, text, text, text, text)',
    'public.admin_set_org_suspended(text, uuid, boolean)',
    'public.admin_add_member(text, uuid, uuid, public.member_role, text)',
    'public.admin_remove_member(text, uuid, uuid)',
    'public.admin_save_notes(text, uuid, text, text)',
    'public.admin_set_milestone(text, uuid, text, boolean)',
    'public.admin_org_backoffice(uuid)',
    'public.admin_org_stats()',
    'public.admin_org_members(uuid)',
    'private.set_admin_actor(text)',
    'private.check_org_settings(text, text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
