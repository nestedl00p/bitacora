-- Phase 7: billing runs, adjustments, payments and balances.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed: El Roble (a7…01) has run N.º 1 issued for Oct 5–11 ($915.30, $500 paid, due Oct 16);
-- Ing. Martínez (a7…02) has a draft for Oct 12–24 with a -$50 adjustment.

-- ── Runs ──────────────────────────────────────────────────────────────────────
select throws_ok(
  $$ insert into public.billing_runs (org_id, contract_id, period_start, period_end, engine_version, input, result, total_cents)
     values ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001',
             '2026-10-10 00:00-06', '2026-10-17 00:00-06', '1.0.0', '{}', '{"totalCents":100}', 100) $$,
  '23P01', null, 'a contract cannot have two runs covering the same moment'
);

select lives_ok(
  $$ insert into public.billing_runs (id, org_id, contract_id, period_start, period_end, engine_version, input, result, total_cents)
     values ('a8000000-0000-4000-a000-0000000000f1', 'a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001',
             '2026-10-12 00:00-06', '2026-11-01 00:00-06', '1.0.0', '{}', '{"totalCents":200000}', 200000) $$,
  'the next period of the same contract can be billed'
);

select throws_ok(
  $$ insert into public.billing_runs (org_id, contract_id, period_start, period_end, engine_version, input, result, total_cents)
     values ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001',
             '2026-11-01 00:00-06', '2026-12-01 00:00-06', '1.0.0', '{}', '{"totalCents":100}', 999) $$,
  '23514', null, 'total_cents must be the engine total'
);

insert into public.contracts (id, org_id, customer_id, start_at, status, policy_version_id, policy_snapshot)
select 'a7000000-0000-4000-a000-0000000000d1', org_id, 'a6000000-0000-4000-a000-000000000002', '2026-12-01 00:00-06', 'draft', id, config
from public.billing_policy_versions where id = 'a3000000-0000-4000-a000-000000000002';

select throws_like(
  $$ insert into public.billing_runs (org_id, contract_id, period_start, period_end, engine_version, input, result, total_cents)
     values ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-0000000000d1',
             '2026-12-01 00:00-06', '2027-01-01 00:00-06', '1.0.0', '{}', '{"totalCents":0}', 0) $$,
  '%only signed contracts%', 'draft contracts cannot be billed'
);

select throws_ok(
  $$ update public.billing_runs set status = 'issued' where id = 'a8000000-0000-4000-a000-000000000002' $$,
  '23514', null, 'an issued run needs a number, issue date and due date'
);

-- ── Issuing ───────────────────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select public.issue_billing_run('a8000000-0000-4000-a000-000000000002', '2026-11-01') $$,
  '42501', null, 'staff cannot issue runs'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"b0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.issue_billing_run('a8000000-0000-4000-a000-000000000002', '2026-11-01') $$,
  'P0002', null, 'another org''s run is not found'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is(public.issue_billing_run('a8000000-0000-4000-a000-000000000002', '2026-11-01'), 2, 'issuing numbers runs consecutively per org');
select throws_ok(
  $$ select public.issue_billing_run('a8000000-0000-4000-a000-000000000002', '2026-11-01') $$,
  'P0001', null, 'a run is issued only once'
);
select is(
  (select row(status, due_on, issued_at is not null)::text from public.billing_runs where id = 'a8000000-0000-4000-a000-000000000002'),
  row('issued'::public.billing_run_status, '2026-11-01'::date, true)::text,
  'the issued run keeps its due date and issue time'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"b0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is(public.issue_billing_run('b8000000-0000-4000-a000-000000000001', '2026-11-05'), 1, 'each org numbers its own runs');
reset role;

-- ── Adjustments ───────────────────────────────────────────────────────────────
select throws_ok(
  $$ insert into public.adjustments (org_id, billing_run_id, amount_cents, reason)
     values ('a1000000-0000-4000-a000-000000000001', 'a8000000-0000-4000-a000-000000000002', -100, 'tarde') $$,
  'P0001', null, 'adjustments cannot be added to an issued run'
);

select throws_ok(
  $$ delete from public.adjustments where id = 'a9000000-0000-4000-a000-000000000001' $$,
  'P0001', null, 'an issued run''s adjustments are frozen'
);

select lives_ok(
  $$ insert into public.adjustments (id, org_id, billing_run_id, amount_cents, reason)
     values ('a9000000-0000-4000-a000-0000000000f1', 'a1000000-0000-4000-a000-000000000001', 'a8000000-0000-4000-a000-0000000000f1', 1500, 'Combustible') $$,
  'adjustments can be added to a draft'
);

select lives_ok(
  $$ delete from public.billing_runs where id = 'a8000000-0000-4000-a000-0000000000f1' $$,
  'deleting a draft takes its adjustments with it'
);
select is((select count(*) from public.adjustments where id = 'a9000000-0000-4000-a000-0000000000f1')::int, 0, 'the draft''s adjustment is gone');

-- ── Payments ──────────────────────────────────────────────────────────────────
insert into public.billing_runs (id, org_id, contract_id, period_start, period_end, engine_version, input, result, total_cents)
values ('a8000000-0000-4000-a000-0000000000f2', 'a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001',
        '2026-10-12 00:00-06', '2026-11-01 00:00-06', '1.0.0', '{}', '{"totalCents":200000}', 200000);

select throws_like(
  $$ insert into public.payments (org_id, contract_id, billing_run_id, amount_cents, method, paid_at)
     values ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 'a8000000-0000-4000-a000-0000000000f2', 100, 'cash', now()) $$,
  '%issued run of its own contract%', 'a payment cannot go to a draft'
);

select throws_like(
  $$ insert into public.payments (org_id, contract_id, billing_run_id, amount_cents, method, paid_at)
     values ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000002', 'a8000000-0000-4000-a000-000000000001', 100, 'cash', now()) $$,
  '%issued run of its own contract%', 'a payment cannot go to another contract''s run'
);

-- ── Balances ──────────────────────────────────────────────────────────────────
select is(
  (select row(paid_cents, outstanding_cents)::text from public.billing_run_balances where billing_run_id = 'a8000000-0000-4000-a000-000000000001'),
  row(50000, 41530)::text,
  'a run''s balance is its total minus its payments'
);

-- Issue the second El Roble run ($2,000.00, due Nov 8): the contract now owes both.
update public.billing_runs set status = 'issued', number = 90, issued_at = now(), due_on = '2026-11-08'
where id = 'a8000000-0000-4000-a000-0000000000f2';

-- $600 more against the newer run, $300 without a run.
insert into public.payments (org_id, contract_id, billing_run_id, amount_cents, method, paid_at) values
  ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 'a8000000-0000-4000-a000-0000000000f2', 60000, 'transfer', now()),
  ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', null, 30000, 'cash', now());

select results_eq(
  $$ select billing_run_id::text, paid_cents, outstanding_cents from public.billing_run_balances
     where contract_id = 'a7000000-0000-4000-a000-000000000001' order by due_on $$,
  $$ values ('a8000000-0000-4000-a000-000000000001', 80000, 11530), ('a8000000-0000-4000-a000-0000000000f2', 60000, 140000) $$,
  'a payment without a run pays the oldest debt first'
);

-- $1,500 more on the newer run is $100 over its total: the excess goes to the older run, which
-- still owes $15.30 after the $300 advance and that $100.
insert into public.payments (org_id, contract_id, billing_run_id, amount_cents, method, paid_at)
values ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 'a8000000-0000-4000-a000-0000000000f2', 150000, 'transfer', now());

select results_eq(
  $$ select billing_run_id::text, paid_cents, outstanding_cents from public.billing_run_balances
     where contract_id = 'a7000000-0000-4000-a000-000000000001' order by due_on $$,
  $$ values ('a8000000-0000-4000-a000-000000000001', 90000, 1530), ('a8000000-0000-4000-a000-0000000000f2', 200000, 0) $$,
  'paying a run beyond its total pays the contract''s other runs'
);

select is(
  (select row(billed_cents, paid_cents, balance_cents)::text from public.contract_balances where contract_id = 'a7000000-0000-4000-a000-000000000001'),
  row(291530, 290000, 1530)::text,
  'the contract balance is everything issued minus everything paid'
);

-- Voiding the newer run: its $2,100 in payments become credit for the older run.
update public.billing_runs set status = 'void', voided_at = now(), void_reason = 'Periodo mal calculado'
where id = 'a8000000-0000-4000-a000-0000000000f2';

select results_eq(
  $$ select billing_run_id::text, paid_cents, outstanding_cents from public.billing_run_balances
     where contract_id = 'a7000000-0000-4000-a000-000000000001' $$,
  $$ values ('a8000000-0000-4000-a000-000000000001', 91530, 0) $$,
  'a void run drops out, and its payments pay what is still owed'
);
select is(
  (select balance_cents from public.contract_balances where contract_id = 'a7000000-0000-4000-a000-000000000001'),
  -198470,
  'what was paid beyond the bills is credit on the contract'
);

select lives_ok(
  $$ insert into public.billing_runs (org_id, contract_id, period_start, period_end, engine_version, input, result, total_cents)
     values ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001',
             '2026-10-12 00:00-06', '2026-11-01 00:00-06', '1.0.0', '{}', '{"totalCents":180000}', 180000) $$,
  'a voided period can be billed again'
);

-- ── Balances follow RLS ───────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"b0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is((select count(*) from public.billing_run_balances where org_id = 'a1000000-0000-4000-a000-000000000001')::int, 0, 'other orgs'' run balances are hidden');
select is((select count(*) from public.contract_balances where org_id = 'a1000000-0000-4000-a000-000000000001')::int, 0, 'other orgs'' contract balances are hidden');
select is((select balance_cents from public.contract_balances where contract_id = 'b7000000-0000-4000-a000-000000000001'), -50000 + 362730, 'an advance counts once a run is issued');
reset role;

-- ── Cadence and payment terms ─────────────────────────────────────────────────
select is(
  (select row(billing_cadence, payment_terms_days)::text from public.orgs where id = 'a1000000-0000-4000-a000-000000000001'),
  row('monthly'::public.billing_cadence, 7)::text,
  'orgs bill monthly with 7 days to pay by default'
);
select is(
  (select billing_cadence from public.contracts where id = 'a7000000-0000-4000-a000-000000000001'),
  'weekly'::public.billing_cadence,
  'a contract can have its own cadence'
);
select throws_ok(
  $$ update public.contracts set payment_terms_days = 181 where id = 'a7000000-0000-4000-a000-000000000002' $$,
  '23514', null, 'payment terms are 0 to 180 days'
);

-- A new contract can set both; leaving them out keeps the org's.
create temp table new_contracts (kind text, id uuid);
grant all on new_contracts to authenticated;
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
insert into new_contracts select 'own', public.create_contract('a1000000-0000-4000-a000-000000000001',
  '{"customer_id":"a6000000-0000-4000-a000-000000000002","start_at":"2027-03-01 00:00-06","billing_cadence":"semimonthly","payment_terms_days":30,
    "machines":[{"machine_id":"a5000000-0000-4000-a000-000000000002"}]}');
insert into new_contracts select 'org', public.create_contract('a1000000-0000-4000-a000-000000000001',
  '{"customer_id":"a6000000-0000-4000-a000-000000000002","start_at":"2027-06-01 00:00-06","billing_cadence":"","machines":[{"machine_id":"a5000000-0000-4000-a000-000000000002"}]}');
reset role;
select is(
  (select row(c.billing_cadence, c.payment_terms_days)::text from public.contracts c join new_contracts n using (id) where n.kind = 'own'),
  row('semimonthly'::public.billing_cadence, 30)::text,
  'a new contract can have its own cadence and payment terms'
);
select is(
  (select row(c.billing_cadence, c.payment_terms_days)::text from public.contracts c join new_contracts n using (id) where n.kind = 'org'),
  row(null::public.billing_cadence, null::integer)::text,
  'a new contract without them follows the org'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
update public.orgs set payment_terms_days = 30 where id = 'a1000000-0000-4000-a000-000000000001';
select is(
  (select payment_terms_days from public.orgs where id = 'a1000000-0000-4000-a000-000000000001'),
  7, 'staff cannot change the org''s payment terms'
);
reset role;

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ update public.orgs set billing_cadence = 'semimonthly', payment_terms_days = 15 where id = 'a1000000-0000-4000-a000-000000000001' $$,
  'owners set the org''s cadence and payment terms'
);
reset role;

select * from finish();
rollback;
