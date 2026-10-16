-- Row Level Security, audit logging, immutability rules and plan limits.

-- ── Membership helpers (security definer so policies don't recurse through org_members RLS) ──
create function private.is_member(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.org_members m
    where m.org_id = p_org and m.user_id = (select auth.uid())
  );
$$;

create function private.is_owner(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.org_members m
    where m.org_id = p_org and m.user_id = (select auth.uid()) and m.role = 'owner'
  );
$$;

revoke all on function private.is_member(uuid), private.is_owner(uuid) from public;
grant execute on function private.is_member(uuid), private.is_owner(uuid) to authenticated;

-- ── Grants: anon never touches tables directly (the QR reporter uses a server route). ──
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

-- ── RLS ───────────────────────────────────────────────────────────────────────
alter table public.plans enable row level security;
create policy plans_read on public.plans for select to authenticated using (true);

alter table public.orgs enable row level security;
create policy orgs_select on public.orgs for select to authenticated using (private.is_member(id));
create policy orgs_update on public.orgs for update to authenticated
  using (private.is_owner(id)) with check (private.is_owner(id));
-- Orgs are created through public.create_org(); plan_id is changed by the service role only.
revoke insert, update, delete on public.orgs from authenticated;
grant update (name, country, currency, timezone, locale, default_policy_id) on public.orgs to authenticated;

alter table public.org_members enable row level security;
create policy org_members_select on public.org_members for select to authenticated using (private.is_member(org_id));
create policy org_members_insert on public.org_members for insert to authenticated with check (private.is_owner(org_id));
create policy org_members_update on public.org_members for update to authenticated
  using (private.is_owner(org_id)) with check (private.is_owner(org_id));
create policy org_members_delete on public.org_members for delete to authenticated using (private.is_owner(org_id));

-- Every member can read; writes split between all members and owners only.
do $$
declare
  t text;
  member_write text[] := array[
    'customers', 'machines', 'contracts', 'contract_machines',
    'downtime_events', 'usage_readings', 'extras'
  ];
  owner_write text[] := array[
    'holidays', 'machine_categories', 'billing_policies', 'billing_runs', 'payments', 'adjustments'
  ];
  read_only text[] := array['notifications', 'audit_log'];
begin
  foreach t in array member_write || owner_write || read_only || array['billing_policy_versions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (private.is_member(org_id))',
      t || '_select', t);
  end loop;

  foreach t in array member_write loop
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (private.is_member(org_id))',
      t || '_insert', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (private.is_member(org_id)) with check (private.is_member(org_id))',
      t || '_update', t);
    -- Deleting operational records is an owner decision.
    execute format(
      'create policy %I on public.%I for delete to authenticated using (private.is_owner(org_id))',
      t || '_delete', t);
  end loop;

  foreach t in array owner_write loop
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (private.is_owner(org_id))',
      t || '_insert', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (private.is_owner(org_id)) with check (private.is_owner(org_id))',
      t || '_update', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated using (private.is_owner(org_id))',
      t || '_delete', t);
  end loop;
end $$;

-- Policy versions: owners insert; nobody updates or deletes (also enforced by trigger).
create policy billing_policy_versions_insert on public.billing_policy_versions
  for insert to authenticated with check (private.is_owner(org_id));

-- ── Audit log ─────────────────────────────────────────────────────────────────
-- Actor: the signed-in user, else whatever a server job or agent set with
-- `set local bitacora.actor = 'agent:field_reporter'`, else 'system'.
create function private.current_actor() returns text
language sql stable set search_path = '' as $$
  select coalesce(
    'user:' || (select auth.uid())::text,
    nullif(current_setting('bitacora.actor', true), ''),
    'system'
  );
$$;

create function private.audit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  old_j jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  new_j jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  row_j jsonb := coalesce(new_j, old_j);
  changes jsonb;
begin
  -- Deleting an org cascades into its rows and its audit log; nothing left to log against.
  if tg_op = 'DELETE' and (
    tg_table_name = 'orgs'
    or not exists (select 1 from public.orgs where id = (old_j ->> 'org_id')::uuid)
  ) then
    return old;
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(k, jsonb_build_array(old_j -> k, new_j -> k)), '{}')
      into changes
      from jsonb_object_keys(new_j) k
      where old_j -> k is distinct from new_j -> k;
    if changes = '{}' then return new; end if;
  else
    changes := row_j;
  end if;

  insert into public.audit_log (org_id, actor, action, entity, entity_id, diff)
  values (
    (case when tg_table_name = 'orgs' then row_j ->> 'id' else row_j ->> 'org_id' end)::uuid,
    private.current_actor(),
    lower(tg_op),
    tg_table_name,
    coalesce(row_j ->> 'id', row_j ->> 'user_id', row_j ->> 'date'),
    changes
  );
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'orgs', 'org_members', 'holidays', 'customers', 'machine_categories', 'machines',
    'billing_policies', 'billing_policy_versions', 'contracts', 'contract_machines',
    'downtime_events', 'usage_readings', 'extras', 'billing_runs', 'payments', 'adjustments'
  ] loop
    execute format(
      'create trigger audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop;
end $$;

-- ── Immutability ──────────────────────────────────────────────────────────────
create function private.forbid_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception '% rows are immutable; create a new version instead', tg_table_name
    using errcode = 'P0001', hint = 'immutable';
end $$;

create trigger immutable before update or delete on public.billing_policy_versions
  for each row execute function private.forbid_change();

-- Issued runs can only be voided; void runs never change. Only drafts may be deleted.
create function private.guard_billing_run() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then
      raise exception 'only draft billing runs can be deleted' using errcode = 'P0001', hint = 'immutable';
    end if;
    return old;
  end if;
  if old.status = 'void' then
    raise exception 'void billing runs are immutable' using errcode = 'P0001', hint = 'immutable';
  end if;
  if old.status = 'issued' then
    if new.status <> 'void'
       or new.voided_at is null
       or coalesce(trim(new.void_reason), '') = ''
       or (to_jsonb(new) - '{status,voided_at,void_reason}'::text[])
          is distinct from (to_jsonb(old) - '{status,voided_at,void_reason}'::text[]) then
      raise exception 'issued billing runs can only be voided (with a reason)' using errcode = 'P0001', hint = 'immutable';
    end if;
  end if;
  return new;
end $$;

create trigger guard before update or delete on public.billing_runs
  for each row execute function private.guard_billing_run();

-- The policy snapshot is frozen once a contract leaves draft.
create function private.guard_contract_snapshot() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status <> 'draft'
     and (new.policy_snapshot is distinct from old.policy_snapshot
          or new.policy_version_id is distinct from old.policy_version_id) then
    raise exception 'the policy snapshot of a signed contract cannot change' using errcode = 'P0001', hint = 'immutable';
  end if;
  return new;
end $$;

create trigger guard_snapshot before update on public.contracts
  for each row execute function private.guard_contract_snapshot();

-- Keep at least one owner per org.
create function private.guard_last_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'owner'
     and (tg_op = 'DELETE' or new.role <> 'owner')
     and exists (select 1 from public.orgs where id = old.org_id)
     and not exists (
       select 1 from public.org_members
       where org_id = old.org_id and role = 'owner' and user_id <> old.user_id
     ) then
    raise exception 'an org must keep at least one owner' using errcode = 'P0001', hint = 'last_owner';
  end if;
  return coalesce(new, old);
end $$;

create trigger guard_last_owner before update or delete on public.org_members
  for each row execute function private.guard_last_owner();

-- ── Plan limits ───────────────────────────────────────────────────────────────
create function private.enforce_machine_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  max_allowed integer;
  active integer;
begin
  if new.status = 'retired' then return new; end if;
  if tg_op = 'UPDATE' and old.status <> 'retired' then return new; end if;
  select p.max_machines into max_allowed
    from public.orgs o join public.plans p on p.id = o.plan_id where o.id = new.org_id;
  if max_allowed is null then return new; end if;
  select count(*) into active from public.machines
    where org_id = new.org_id and status <> 'retired' and id <> new.id;
  if active >= max_allowed then
    raise exception 'plan limit reached: % active machines', max_allowed
      using errcode = 'P0001', hint = 'plan_limit:machines';
  end if;
  return new;
end $$;

create trigger plan_limit before insert or update of status on public.machines
  for each row execute function private.enforce_machine_limit();

create function private.enforce_user_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  max_allowed integer;
  members integer;
begin
  select p.max_users into max_allowed
    from public.orgs o join public.plans p on p.id = o.plan_id where o.id = new.org_id;
  if max_allowed is null then return new; end if;
  select count(*) into members from public.org_members where org_id = new.org_id;
  if members >= max_allowed then
    raise exception 'plan limit reached: % users', max_allowed
      using errcode = 'P0001', hint = 'plan_limit:users';
  end if;
  return new;
end $$;

create trigger plan_limit before insert on public.org_members
  for each row execute function private.enforce_user_limit();

-- ── Org creation ──────────────────────────────────────────────────────────────
-- El Salvador national holidays (Código de Trabajo, art. 190). Verify each year; orgs can edit them.
create function private.seed_sv_holidays(p_org uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.holidays (org_id, date, name) values
    (p_org, '2026-01-01', 'Año Nuevo'),
    (p_org, '2026-04-02', 'Jueves Santo'),
    (p_org, '2026-04-03', 'Viernes Santo'),
    (p_org, '2026-04-04', 'Sábado Santo'),
    (p_org, '2026-05-01', 'Día del Trabajo'),
    (p_org, '2026-05-10', 'Día de la Madre'),
    (p_org, '2026-06-17', 'Día del Padre'),
    (p_org, '2026-08-06', 'Fiestas Agostinas'),
    (p_org, '2026-09-15', 'Día de la Independencia'),
    (p_org, '2026-11-02', 'Día de los Difuntos'),
    (p_org, '2026-12-25', 'Navidad'),
    (p_org, '2027-01-01', 'Año Nuevo'),
    (p_org, '2027-03-25', 'Jueves Santo'),
    (p_org, '2027-03-26', 'Viernes Santo'),
    (p_org, '2027-03-27', 'Sábado Santo'),
    (p_org, '2027-05-01', 'Día del Trabajo'),
    (p_org, '2027-05-10', 'Día de la Madre'),
    (p_org, '2027-06-17', 'Día del Padre'),
    (p_org, '2027-08-06', 'Fiestas Agostinas'),
    (p_org, '2027-09-15', 'Día de la Independencia'),
    (p_org, '2027-11-02', 'Día de los Difuntos'),
    (p_org, '2027-12-25', 'Navidad')
  on conflict do nothing;
$$;

-- Creates an org with the caller as owner, in one transaction. The app passes the starting
-- policies (the presets live in @bitacora/billing and are validated there):
--   [{ "name": "...", "preset_id": "...", "config": {...}, "is_default": true }, ...]
create function public.create_org(p_name text, p_display_name text default null, p_policies jsonb default '[]')
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  new_org uuid;
  p jsonb;
  policy uuid;
  version uuid;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if jsonb_typeof(p_policies) <> 'array' then
    raise exception 'p_policies must be an array' using errcode = '22023';
  end if;

  insert into public.orgs (name) values (trim(p_name)) returning id into new_org;
  insert into public.org_members (org_id, user_id, role, display_name)
    values (new_org, uid, 'owner', nullif(trim(p_display_name), ''));
  perform private.seed_sv_holidays(new_org);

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

  return new_org;
end $$;

revoke all on function public.create_org(text, text, jsonb) from public, anon;
grant execute on function public.create_org(text, text, jsonb) to authenticated;
