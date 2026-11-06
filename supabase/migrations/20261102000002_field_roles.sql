-- Mechanics and operators don't see money: billing policies, runs, adjustments, payments,
-- contract extras, and other people's fund transfers. Owners and office staff see it as before.
-- Their phones will hold an offline copy, so this also keeps billing data off field phones.

create function private.can_see_money(p_org uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.org_members m
    where m.org_id = p_org and m.user_id = (select auth.uid()) and m.role in ('owner', 'staff')
  );
$$;

revoke all on function private.can_see_money(uuid) from public;
grant execute on function private.can_see_money(uuid) to authenticated;

do $$
declare t text;
begin
  foreach t in array array['billing_policies', 'billing_policy_versions', 'billing_runs', 'payments', 'adjustments', 'extras'] loop
    execute format('drop policy %I on public.%I', t || '_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (private.can_see_money(org_id))',
      t || '_select', t);
  end loop;
end $$;

-- Extras are written by any member today; field roles no longer can.
drop policy extras_insert on public.extras;
drop policy extras_update on public.extras;
create policy extras_insert on public.extras for insert to authenticated with check (private.can_see_money(org_id));
create policy extras_update on public.extras for update to authenticated
  using (private.can_see_money(org_id)) with check (private.can_see_money(org_id));

-- A mechanic holding petty cash still sees the money sent to them (and so their balance).
drop policy fund_transfers_select on public.fund_transfers;
create policy fund_transfers_select on public.fund_transfers for select to authenticated
  using (private.can_see_money(org_id) or (private.is_member(org_id) and holder_user_id = (select auth.uid())));

-- The audit log keeps copies of billing and payment rows, WhatsApp messages carry amounts owed,
-- and agent drafts include collection reminders and payment plans: none of it is field work.
do $$
declare t text;
begin
  foreach t in array array['audit_log', 'notifications', 'agent_drafts'] loop
    execute format('drop policy %I on public.%I', t || '_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (private.can_see_money(org_id))',
      t || '_select', t);
  end loop;
end $$;

-- Contracts hold the rates (policy snapshots and overrides). Field roles don't read them, and only
-- owners and office staff create or change customers and contracts.
do $$
declare t text;
begin
  foreach t in array array['contracts', 'contract_machines'] loop
    execute format('drop policy %I on public.%I', t || '_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (private.can_see_money(org_id))',
      t || '_select', t);
  end loop;
  foreach t in array array['contracts', 'contract_machines', 'customers'] loop
    execute format('drop policy %I on public.%I', t || '_insert', t);
    execute format('drop policy %I on public.%I', t || '_update', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (private.can_see_money(org_id))',
      t || '_insert', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (private.can_see_money(org_id)) with check (private.can_see_money(org_id))',
      t || '_update', t);
  end loop;
end $$;

-- Where each rented machine is, without the contract's rates: what a mechanic or operator needs
-- to find it. Runs as its owner, so it checks membership itself.
create view public.machine_locations with (security_barrier) as
  select cm.machine_id, c.org_id, c.id as contract_id, c.reference, cu.id as customer_id, cu.name as customer_name, cm.on_rent_at
  from public.contract_machines cm
  join public.contracts c on c.id = cm.contract_id
  join public.customers cu on cu.id = c.customer_id
  where c.status = 'active' and cm.off_rent_at is null and private.is_member(c.org_id);

revoke all on public.machine_locations from anon, public;
grant select on public.machine_locations to authenticated;
