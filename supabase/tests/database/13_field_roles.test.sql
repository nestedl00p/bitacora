-- Mechanics and operators: field work only, no money and no contracts.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed (supabase/seed.sql), org A: Carlos (owner a0…01) and Miguel (a0…02), who becomes a mechanic
-- here and later an operator. Carlos sends petty cash to Miguel and to someone outside the app.

create function pg_temp.affected(q text) returns bigint language plpgsql as $f$
declare n bigint;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $f$;

-- What the owner sees, to compare with.
create temp table owner_sees as
  select (select count(*) from public.machine_locations) as locations,
         (select count(*) from public.contracts) as contracts;
grant select, update on owner_sees to authenticated;

insert into public.fund_transfers (org_id, sent_at, amount_cents, holder_user_id, source)
  values ('a1000000-0000-4000-a000-000000000001', now(), 30000, 'a0000000-0000-4000-a000-000000000002', 'cash');
insert into public.fund_transfers (org_id, sent_at, amount_cents, holder_name, source)
  values ('a1000000-0000-4000-a000-000000000001', now(), 5000, 'Mecánico externo', 'cash');

update public.org_members set role = 'mechanic'
  where user_id = 'a0000000-0000-4000-a000-000000000002' and org_id = 'a1000000-0000-4000-a000-000000000001';

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
update owner_sees set locations = (select count(*) from public.machine_locations), contracts = (select count(*) from public.contracts);
select ok((select locations from owner_sees) > 0, 'the seed has machines out on rent');

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select is((select count(*) from public.billing_policies), 0::bigint, 'a mechanic sees no billing policies');
select is((select count(*) from public.billing_policy_versions), 0::bigint, 'nor policy versions');
select is((select count(*) from public.billing_runs), 0::bigint, 'nor billing runs');
select is((select count(*) from public.adjustments), 0::bigint, 'nor adjustments');
select is((select count(*) from public.payments), 0::bigint, 'nor payments');
select is((select count(*) from public.extras), 0::bigint, 'nor contract extras');
select is((select count(*) from public.machine_income), 0::bigint, 'nor income');
select is((select count(*) from public.contracts), 0::bigint, 'nor contracts, which hold the rates');
select is((select count(*) from public.contract_machines), 0::bigint, 'nor the machines on them');
select is((select count(*) from public.audit_log), 0::bigint, 'nor the audit log, which copies billing rows');
select is((select count(*) from public.notifications), 0::bigint, 'nor WhatsApp messages');
select is((select count(*) from public.agent_drafts), 0::bigint, 'nor agent drafts');
select is((select count(*) from public.billing_run_balances), 0::bigint, 'nor run balances');
select is((select count(*) from public.contract_balances), 0::bigint, 'nor contract balances');

select is(
  (select count(*) from public.fund_transfers where holder_user_id <> 'a0000000-0000-4000-a000-000000000002'),
  0::bigint, 'a mechanic sees no money sent to others'
);
select ok((select count(*) from public.fund_transfers) > 0, 'but sees the money sent to them');
select ok(
  (select balance_cents from public.fund_balances where holder_user_id = 'a0000000-0000-4000-a000-000000000002') is not null,
  'and their own balance'
);

select is(
  (select count(*) from public.expenses
    where 'a0000000-0000-4000-a000-000000000002' not in (coalesce(holder_user_id, '00000000-0000-0000-0000-000000000000'), coalesce(created_by, '00000000-0000-0000-0000-000000000000'))),
  0::bigint, 'nor other people''s expenses'
);
select is(
  (select count(*) from public.fund_balances where holder_user_id is distinct from 'a0000000-0000-4000-a000-000000000002'),
  0::bigint, 'nor other people''s petty-cash balances'
);

select is((select count(*) from public.machine_locations), (select locations from owner_sees), 'a mechanic sees where every rented machine is');
select ok((select count(*) from public.machines) > 0, 'and the machines');
select ok((select count(*) from public.customers) > 0, 'and customer names');

select throws_ok(
  $$ insert into public.customers (org_id, name) values ('a1000000-0000-4000-a000-000000000001', 'Nuevo') $$,
  '42501', null, 'a mechanic cannot add customers'
);
select is(
  pg_temp.affected($q$ update public.customers set notes = 'x' $q$),
  0::bigint, 'nor change them'
);
select throws_ok(
  $$ insert into public.extras (org_id, contract_id, kind, code, unit, quantity, unit_price_cents)
     values ('a1000000-0000-4000-a000-000000000001', gen_random_uuid(), 'fuel', 'fuel', 'flat', 1, 100) $$,
  '42501', null, 'nor add contract extras'
);

select lives_ok(
  $$ insert into public.usage_readings (org_id, machine_id, kind, hour_meter, read_at, source)
     select org_id, id, 'manual', 999999, now(), 'dashboard' from public.machines
     where org_id = 'a1000000-0000-4000-a000-000000000001' and status <> 'retired' limit 1 $$,
  'a mechanic still records readings'
);

reset role;
update public.org_members set role = 'operator'
  where user_id = 'a0000000-0000-4000-a000-000000000002' and org_id = 'a1000000-0000-4000-a000-000000000001';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select is((select count(*) from public.payments), 0::bigint, 'an operator sees no payments');
select is((select count(*) from public.contracts), 0::bigint, 'nor contracts');
select is((select count(*) from public.machine_locations), (select locations from owner_sees), 'but sees where machines are');

reset role;
update public.org_members set role = 'staff'
  where user_id = 'a0000000-0000-4000-a000-000000000002' and org_id = 'a1000000-0000-4000-a000-000000000001';
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
select is((select count(*) from public.contracts), (select contracts from owner_sees), 'office staff still see every contract');
select ok((select count(*) from public.payments) > 0, 'and payments');

-- Taking Miguel off the team keeps the petty cash he received, under his name.
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ delete from public.org_members
     where org_id = 'a1000000-0000-4000-a000-000000000001' and user_id = 'a0000000-0000-4000-a000-000000000002' $$,
  'an owner can remove someone who held petty cash'
);
select is(
  (select count(*) from public.fund_transfers where holder_user_id = 'a0000000-0000-4000-a000-000000000002'),
  0::bigint, 'their transfers no longer point at the membership'
);
select ok(
  exists (select 1 from public.fund_transfers where holder_user_id is null and holder_name is not null and amount_cents = 30000),
  'and stay, under their name'
);

select * from finish();
rollback;
