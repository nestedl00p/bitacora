-- Phase 3: policies, contracts and the spreadsheet importer.
-- Multi-row writes go through these functions so they happen in one transaction. They run as
-- the caller (security invoker), so RLS still decides who may write what.

-- ── Columns ───────────────────────────────────────────────────────────────────
alter table public.contracts add column reference text; -- the owner's own contract number, if any

-- The machine's category policy, frozen at signing. Null means the contract policy applies.
alter table public.contract_machines add column policy_snapshot jsonb
  check (policy_snapshot is null or (jsonb_typeof(policy_snapshot) = 'object' and policy_snapshot ->> 'schemaVersion' = '1'));

-- Machine names identify machines in the field, on QR labels and in imports.
create unique index machines_org_name_idx on public.machines (org_id, lower(trim(name))) where status <> 'retired';

-- ── Snapshots stay frozen once signed ─────────────────────────────────────────
create function private.guard_machine_snapshot() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.policy_snapshot is distinct from old.policy_snapshot
     and exists (select 1 from public.contracts c where c.id = old.contract_id and c.status <> 'draft') then
    raise exception 'the policy snapshot of a signed contract cannot change' using errcode = 'P0001', hint = 'immutable';
  end if;
  return new;
end $$;

create trigger guard_snapshot before update on public.contract_machines
  for each row execute function private.guard_machine_snapshot();

-- ── A machine is on at most one active contract at a time ─────────────────────
create function private.check_machine_overlap(p_contract uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  clash text;
begin
  select m.name into clash
  from public.contract_machines a
  join public.contract_machines b on b.machine_id = a.machine_id and b.id <> a.id
  join public.contracts cb on cb.id = b.contract_id
  join public.machines m on m.id = a.machine_id
  where a.contract_id = p_contract
    and (cb.status = 'active' or b.contract_id = p_contract)
    and tstzrange(a.on_rent_at, coalesce(a.off_rent_at, 'infinity')) && tstzrange(b.on_rent_at, coalesce(b.off_rent_at, 'infinity'))
  limit 1;
  if clash is not null then
    raise exception 'machine % is already on rent for those dates', clash
      using errcode = 'P0001', hint = 'machine_overlap', detail = clash;
  end if;
end $$;

create function private.on_contract_machine_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.contracts c where c.id = new.contract_id and c.status = 'active') then
    perform private.check_machine_overlap(new.contract_id);
  end if;
  return new;
end $$;

create trigger check_overlap after insert or update of machine_id, on_rent_at, off_rent_at on public.contract_machines
  for each row execute function private.on_contract_machine_change();

create function private.on_contract_activate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.check_machine_overlap(new.id);
  return new;
end $$;

create trigger check_overlap after update of status on public.contracts
  for each row when (new.status = 'active' and old.status <> 'active')
  execute function private.on_contract_activate();

-- ── Machine status follows contracts and downtime ─────────────────────────────
-- down: an open downtime event; rented: on an active contract right now; else available.
-- Retired machines are left alone. Rentals that start or end later are picked up the next
-- time the machine changes (and by the daily job in Phase 5).
create function private.refresh_machine_status(p_machine uuid) returns void
language sql security definer set search_path = '' as $$
  update public.machines m set status = s.status
  from (
    select case
      when exists (select 1 from public.downtime_events e where e.machine_id = p_machine and e.ended_at is null)
        then 'down'
      when exists (
        select 1 from public.contract_machines cm
        join public.contracts c on c.id = cm.contract_id
        where cm.machine_id = p_machine and c.status = 'active'
          and cm.on_rent_at <= now() and (cm.off_rent_at is null or cm.off_rent_at > now())
      ) then 'rented'
      else 'available'
    end::public.machine_status as status
  ) s
  where m.id = p_machine and m.status <> 'retired' and m.status <> s.status;
$$;

create function private.on_machine_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.refresh_machine_status(new.machine_id);
  elsif tg_op = 'DELETE' then
    perform private.refresh_machine_status(old.machine_id);
  else
    perform private.refresh_machine_status(old.machine_id);
    if new.machine_id <> old.machine_id then
      perform private.refresh_machine_status(new.machine_id);
    end if;
  end if;
  return coalesce(new, old);
end $$;

create trigger machine_status after insert or update or delete on public.contract_machines
  for each row execute function private.on_machine_activity();
create trigger machine_status after insert or update or delete on public.downtime_events
  for each row execute function private.on_machine_activity();

create function private.on_contract_status() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  m uuid;
begin
  for m in select distinct machine_id from public.contract_machines where contract_id = new.id loop
    perform private.refresh_machine_status(m);
  end loop;
  return new;
end $$;

create function private.on_machine_reactivated() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.refresh_machine_status(new.id);
  return new;
end $$;

create trigger machine_status after update of status on public.machines
  for each row when (old.status = 'retired' and new.status <> 'retired')
  execute function private.on_machine_reactivated();

create trigger machine_status after update of status on public.contracts
  for each row when (new.status is distinct from old.status)
  execute function private.on_contract_status();

-- ── Policies ──────────────────────────────────────────────────────────────────
-- Creates a policy (p_policy null) or adds a new version of an existing one. The app validates
-- p_config with PolicySchema from @bitacora/billing before calling this. Owners only (RLS).
create function public.save_policy(p_org uuid, p_policy uuid, p_name text, p_config jsonb)
returns uuid
language plpgsql set search_path = '' as $$
declare
  policy uuid := p_policy;
  next_version integer;
  version uuid;
begin
  if policy is null then
    insert into public.billing_policies (org_id, name) values (p_org, trim(p_name)) returning id into policy;
  else
    update public.billing_policies set name = trim(p_name) where id = policy and org_id = p_org;
    if not found then
      raise exception 'policy not found' using errcode = 'P0002';
    end if;
  end if;

  select coalesce(max(v.version), 0) + 1 into next_version
    from public.billing_policy_versions v where v.policy_id = policy;
  insert into public.billing_policy_versions (org_id, policy_id, version, config)
    values (p_org, policy, next_version, p_config)
    returning id into version;
  update public.billing_policies set current_version_id = version where id = policy;
  return policy;
end $$;

-- ── Contracts ─────────────────────────────────────────────────────────────────
-- The machine's category policy config, when the category has one that differs from the
-- contract's policy; null otherwise.
create function private.category_policy_snapshot(p_machine uuid, p_contract_policy uuid) returns jsonb
language sql stable set search_path = '' as $$
  select v.config
  from public.machines m
  join public.machine_categories cat on cat.id = m.category_id
  join public.billing_policies p on p.id = cat.default_policy_id
  join public.billing_policy_versions v on v.id = p.current_version_id
  where m.id = p_machine and p.id is distinct from p_contract_policy;
$$;

-- Inserts a draft contract and its machines. Machines: [{machine_id, on_rent_at?, off_rent_at?,
-- slot?, rate_overrides?}]; on/off-rent default to the contract's start/end.
create function private.insert_contract(
  p_org uuid, p_customer uuid, p_policy uuid, p_start timestamptz, p_end timestamptz,
  p_reference text, p_notes text, p_machines jsonb
) returns uuid
language plpgsql set search_path = '' as $$
declare
  policy uuid := p_policy;
  version uuid;
  config jsonb;
  contract uuid;
  m jsonb;
begin
  if policy is null then
    select o.default_policy_id into policy from public.orgs o where o.id = p_org;
  end if;
  select p.current_version_id, v.config into version, config
    from public.billing_policies p
    join public.billing_policy_versions v on v.id = p.current_version_id
    where p.id = policy and p.org_id = p_org;
  if version is null then
    raise exception 'billing policy not found' using errcode = 'P0001', hint = 'policy_missing';
  end if;
  if jsonb_typeof(p_machines) <> 'array' or jsonb_array_length(p_machines) = 0 then
    raise exception 'a contract needs at least one machine' using errcode = 'P0001', hint = 'no_machines';
  end if;

  insert into public.contracts (org_id, customer_id, start_at, end_at, status, policy_version_id, policy_snapshot, reference, notes)
    values (p_org, p_customer, p_start, p_end, 'draft', version, config,
            nullif(trim(p_reference), ''), nullif(trim(p_notes), ''))
    returning id into contract;

  for m in select * from jsonb_array_elements(p_machines) loop
    insert into public.contract_machines (org_id, contract_id, machine_id, slot, rate_overrides, on_rent_at, off_rent_at, policy_snapshot)
    values (
      p_org, contract, (m ->> 'machine_id')::uuid, nullif(m ->> 'slot', ''),
      nullif(m -> 'rate_overrides', 'null'::jsonb),
      coalesce((m ->> 'on_rent_at')::timestamptz, p_start),
      case when m ? 'off_rent_at' then (m ->> 'off_rent_at')::timestamptz else p_end end,
      private.category_policy_snapshot((m ->> 'machine_id')::uuid, policy)
    );
  end loop;
  return contract;
end $$;

-- Signing re-takes every snapshot from the policies' current versions, then freezes them.
create function public.sign_contract(p_contract uuid) returns void
language plpgsql set search_path = '' as $$
declare
  c public.contracts;
  policy uuid;
begin
  select * into c from public.contracts where id = p_contract for update;
  if not found then
    raise exception 'contract not found' using errcode = 'P0002';
  end if;
  if c.status <> 'draft' then
    raise exception 'only draft contracts can be signed' using errcode = 'P0001', hint = 'not_draft';
  end if;

  select v.policy_id into policy from public.billing_policy_versions v where v.id = c.policy_version_id;
  update public.contracts ct set policy_version_id = p.current_version_id, policy_snapshot = v.config
    from public.billing_policies p
    join public.billing_policy_versions v on v.id = p.current_version_id
    where ct.id = p_contract and p.id = policy;
  update public.contract_machines cm set policy_snapshot = private.category_policy_snapshot(cm.machine_id, policy)
    where cm.contract_id = p_contract;
  update public.contracts set status = 'active' where id = p_contract;
end $$;

-- p: {customer_id | customer: {name, phone_whatsapp?, tax_id?, email?}, policy_id?, start_at, end_at?,
--     reference?, notes?, sign?, machines: [...]}
create function public.create_contract(p_org uuid, p jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  customer uuid := (p ->> 'customer_id')::uuid;
  contract uuid;
begin
  if customer is null then
    insert into public.customers (org_id, name, phone_whatsapp, tax_id, email)
      values (p_org, trim(p -> 'customer' ->> 'name'), nullif(p -> 'customer' ->> 'phone_whatsapp', ''),
              nullif(trim(p -> 'customer' ->> 'tax_id'), ''), nullif(trim(p -> 'customer' ->> 'email'), ''))
      returning id into customer;
  end if;

  contract := private.insert_contract(
    p_org, customer, (p ->> 'policy_id')::uuid, (p ->> 'start_at')::timestamptz, (p ->> 'end_at')::timestamptz,
    p ->> 'reference', p ->> 'notes', p -> 'machines'
  );
  if coalesce((p ->> 'sign')::boolean, false) then
    perform public.sign_contract(contract);
  end if;
  return contract;
end $$;

-- Adds a machine to a contract. For a swap, p_replaces is the contract_machines row of the
-- machine it replaces: that one comes off rent when the new one goes on, both share a slot
-- (so they are priced as one continuous rental) and the new one keeps its special rates.
create function public.add_contract_machine(
  p_contract uuid, p_machine uuid, p_on_rent timestamptz, p_replaces uuid default null, p_rate_overrides jsonb default null
) returns uuid
language plpgsql set search_path = '' as $$
declare
  c public.contracts;
  old_row public.contract_machines;
  policy uuid;
  new_slot text;
  rates jsonb := p_rate_overrides;
  new_id uuid;
begin
  select * into c from public.contracts where contracts.id = p_contract;
  if not found then
    raise exception 'contract not found' using errcode = 'P0002';
  end if;
  if c.status not in ('draft', 'active') then
    raise exception 'the contract is closed' using errcode = 'P0001', hint = 'contract_closed';
  end if;

  if p_replaces is not null then
    select * into old_row from public.contract_machines cm where cm.id = p_replaces and cm.contract_id = p_contract;
    if not found then
      raise exception 'machine to replace not found' using errcode = 'P0002';
    end if;
    if p_on_rent < old_row.on_rent_at then
      raise exception 'the swap is before the replaced machine went on rent' using errcode = 'P0001', hint = 'end_before_on_rent';
    end if;
    new_slot := coalesce(old_row.slot, old_row.id::text);
    rates := coalesce(rates, old_row.rate_overrides);
    update public.contract_machines cm
      set slot = new_slot, off_rent_at = least(coalesce(cm.off_rent_at, p_on_rent), p_on_rent)
      where cm.id = p_replaces;
  end if;

  select v.policy_id into policy from public.billing_policy_versions v where v.id = c.policy_version_id;
  insert into public.contract_machines (org_id, contract_id, machine_id, slot, rate_overrides, on_rent_at, off_rent_at, policy_snapshot)
    values (c.org_id, c.id, p_machine, new_slot, rates, p_on_rent, c.end_at,
            private.category_policy_snapshot(p_machine, policy))
    returning contract_machines.id into new_id;
  return new_id;
end $$;

-- Ends the contract: every machine still on rent comes off at p_end_at.
create function public.close_contract(p_contract uuid, p_end_at timestamptz) returns void
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.contract_machines where contract_id = p_contract and on_rent_at > p_end_at) then
    raise exception 'a machine goes on rent after that date' using errcode = 'P0001', hint = 'end_before_on_rent';
  end if;
  update public.contract_machines set off_rent_at = p_end_at
    where contract_id = p_contract and (off_rent_at is null or off_rent_at > p_end_at);
  update public.contracts set end_at = p_end_at, status = 'closed'
    where id = p_contract and status = 'active';
  if not found then
    raise exception 'only active contracts can be closed' using errcode = 'P0001', hint = 'not_active';
  end if;
end $$;

-- ── Spreadsheet import ────────────────────────────────────────────────────────
-- Imports a parsed, validated schedule in one transaction. Customers, machines and categories
-- are matched by name (case-insensitive) and created when missing; existing records only get
-- empty fields filled in. A contract that already exists (same customer, start and reference)
-- is skipped, so importing the same file twice is safe. Owners only.
-- p: {policy_id?, customers: [{name, phone_whatsapp?, tax_id?, email?}],
--     machines: [{name, serial?, category?}],
--     contracts: [{customer, reference?, start_at, end_at?, status: active|closed, notes?,
--                  machines: [{machine, on_rent_at, off_rent_at?, rate_overrides?}]}]}
create function public.import_schedule(p_org uuid, p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  r jsonb;
  m jsonb;
  match_id uuid;
  category uuid;
  customer uuid;
  contract uuid;
  machines jsonb;
  stats jsonb := jsonb_build_object(
    'customers_created', 0, 'customers_matched', 0, 'machines_created', 0, 'machines_matched', 0,
    'categories_created', 0, 'contracts_created', 0, 'contracts_skipped', 0
  );
begin
  if not private.is_owner(p_org) then
    raise exception 'only owners can import' using errcode = '42501';
  end if;

  for r in select * from jsonb_array_elements(coalesce(p -> 'customers', '[]')) loop
    select c.id into match_id from public.customers c
      where c.org_id = p_org and lower(trim(c.name)) = lower(trim(r ->> 'name')) order by c.created_at limit 1;
    if match_id is null then
      insert into public.customers (org_id, name, phone_whatsapp, tax_id, email)
        values (p_org, trim(r ->> 'name'), nullif(r ->> 'phone_whatsapp', ''), nullif(trim(r ->> 'tax_id'), ''),
                nullif(trim(r ->> 'email'), ''));
      stats := jsonb_set(stats, '{customers_created}', to_jsonb((stats ->> 'customers_created')::int + 1));
    else
      update public.customers c set
        phone_whatsapp = coalesce(c.phone_whatsapp, nullif(r ->> 'phone_whatsapp', '')),
        tax_id = coalesce(c.tax_id, nullif(trim(r ->> 'tax_id'), '')),
        email = coalesce(c.email, nullif(trim(r ->> 'email'), ''))
        where c.id = match_id;
      stats := jsonb_set(stats, '{customers_matched}', to_jsonb((stats ->> 'customers_matched')::int + 1));
    end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p -> 'machines', '[]')) loop
    category := null;
    if nullif(trim(r ->> 'category'), '') is not null then
      select c.id into category from public.machine_categories c
        where c.org_id = p_org and lower(trim(c.name)) = lower(trim(r ->> 'category')) limit 1;
      if category is null then
        insert into public.machine_categories (org_id, name) values (p_org, trim(r ->> 'category')) returning machine_categories.id into category;
        stats := jsonb_set(stats, '{categories_created}', to_jsonb((stats ->> 'categories_created')::int + 1));
      end if;
    end if;

    select mm.id into match_id from public.machines mm
      where mm.org_id = p_org and mm.status <> 'retired' and lower(trim(mm.name)) = lower(trim(r ->> 'name'));
    if match_id is null then
      insert into public.machines (org_id, name, serial, category_id)
        values (p_org, trim(r ->> 'name'), nullif(trim(r ->> 'serial'), ''), category);
      stats := jsonb_set(stats, '{machines_created}', to_jsonb((stats ->> 'machines_created')::int + 1));
    else
      update public.machines mm set
        serial = coalesce(mm.serial, nullif(trim(r ->> 'serial'), '')),
        category_id = coalesce(mm.category_id, category)
        where mm.id = match_id;
      stats := jsonb_set(stats, '{machines_matched}', to_jsonb((stats ->> 'machines_matched')::int + 1));
    end if;
  end loop;

  for r in select * from jsonb_array_elements(coalesce(p -> 'contracts', '[]')) loop
    select c.id into customer from public.customers c
      where c.org_id = p_org and lower(trim(c.name)) = lower(trim(r ->> 'customer')) order by c.created_at limit 1;
    if customer is null then
      raise exception 'customer % is not in the import', r ->> 'customer' using errcode = '22023';
    end if;

    if exists (
      select 1 from public.contracts c
      where c.org_id = p_org and c.customer_id = customer and c.status <> 'cancelled'
        and c.start_at = (r ->> 'start_at')::timestamptz
        and c.reference is not distinct from nullif(trim(r ->> 'reference'), '')
    ) then
      stats := jsonb_set(stats, '{contracts_skipped}', to_jsonb((stats ->> 'contracts_skipped')::int + 1));
      continue;
    end if;

    machines := '[]';
    for m in select * from jsonb_array_elements(r -> 'machines') loop
      select mm.id into match_id from public.machines mm
        where mm.org_id = p_org and mm.status <> 'retired' and lower(trim(mm.name)) = lower(trim(m ->> 'machine'));
      if match_id is null then
        raise exception 'machine % is not in the import', m ->> 'machine' using errcode = '22023';
      end if;
      machines := machines || jsonb_build_array(
        jsonb_build_object('machine_id', match_id, 'on_rent_at', m -> 'on_rent_at', 'off_rent_at', m -> 'off_rent_at',
                           'rate_overrides', m -> 'rate_overrides'));
    end loop;

    contract := private.insert_contract(
      p_org, customer, (p ->> 'policy_id')::uuid, (r ->> 'start_at')::timestamptz, (r ->> 'end_at')::timestamptz,
      r ->> 'reference', r ->> 'notes', machines
    );
    if r ->> 'status' = 'closed' then
      update public.contracts set status = 'closed' where contracts.id = contract;
    else
      perform public.sign_contract(contract);
    end if;
    stats := jsonb_set(stats, '{contracts_created}', to_jsonb((stats ->> 'contracts_created')::int + 1));
  end loop;

  return stats;
end $$;

-- ── Grants ────────────────────────────────────────────────────────────────────
revoke all on function
  public.save_policy(uuid, uuid, text, jsonb),
  public.sign_contract(uuid),
  public.create_contract(uuid, jsonb),
  public.add_contract_machine(uuid, uuid, timestamptz, uuid, jsonb),
  public.close_contract(uuid, timestamptz),
  public.import_schedule(uuid, jsonb)
from public, anon;
grant execute on function
  public.save_policy(uuid, uuid, text, jsonb),
  public.sign_contract(uuid),
  public.create_contract(uuid, jsonb),
  public.add_contract_machine(uuid, uuid, timestamptz, uuid, jsonb),
  public.close_contract(uuid, timestamptz),
  public.import_schedule(uuid, jsonb)
to authenticated;

revoke all on function private.insert_contract(uuid, uuid, uuid, timestamptz, timestamptz, text, text, jsonb),
  private.category_policy_snapshot(uuid, uuid) from public;
grant execute on function private.insert_contract(uuid, uuid, uuid, timestamptz, timestamptz, text, text, jsonb),
  private.category_policy_snapshot(uuid, uuid) to authenticated;
