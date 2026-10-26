-- Money sent to the person in charge, the expenses they account for, and direct payments.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed (supabase/seed.sql), org A: Carlos (owner a0…01) sent Miguel (staff a0…02) $300 + $50;
-- Miguel accounted for $104.50 + $136 + $15. The water pump order (af…03) was paid directly.

-- Rows a statement changed, run as the current role (RLS applies).
create function pg_temp.affected(q text) returns bigint language plpgsql as $f$
declare n bigint;
begin
  execute q;
  get diagnostics n = row_count;
  return n;
end $f$;

select results_eq(
  $$ select received_cents, spent_cents, balance_cents from public.fund_balances
     where holder_user_id = 'a0000000-0000-4000-a000-000000000002' $$,
  $$ values (35000::bigint, 25550::bigint, 9450::bigint) $$,
  'a balance is what was received minus what was accounted for'
);
select is(
  (select machine_id from public.expenses where part_order_id = 'af000000-0000-4000-a000-000000000002'),
  'a5000000-0000-4000-a000-000000000001'::uuid, 'a linked expense takes its machine from what it paid'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select throws_ok(
  $$ insert into public.fund_transfers (org_id, sent_at, amount_cents, holder_user_id, source)
     values ('a1000000-0000-4000-a000-000000000001', now(), 100, 'a0000000-0000-4000-a000-000000000002', 'cash') $$,
  '42501', null, 'staff cannot record money sent'
);
select lives_ok(
  $$ insert into public.expenses (org_id, paid_at, amount_cents, paid_with, holder_user_id, supplier, ccf_number, maintenance_event_id)
     values ('a1000000-0000-4000-a000-000000000001', now(), 2500, 'fund', 'a0000000-0000-4000-a000-000000000002', 'Taller',
             'CCF-9', 'ae000000-0000-4000-a000-000000000002') $$,
  'staff record an expense paid with the money they received'
);
select is(
  (select balance_cents from public.fund_balances where holder_user_id = 'a0000000-0000-4000-a000-000000000002'),
  6950::bigint, 'and their balance goes down'
);
select throws_ok(
  $$ insert into public.expenses (org_id, paid_at, amount_cents, paid_with)
     values ('a1000000-0000-4000-a000-000000000001', now(), 100, 'fund') $$,
  '23514', null, 'an expense paid with received money names who paid it'
);
select throws_ok(
  $$ insert into public.expenses (org_id, paid_at, amount_cents, paid_with)
     values ('a1000000-0000-4000-a000-000000000001', now(), 100, 'direct') $$,
  '23514', null, 'a direct payment says where the money came from'
);
select throws_ok(
  $$ insert into public.expenses (org_id, paid_at, amount_cents, paid_with, source, part_order_id, fuel_log_id)
     values ('a1000000-0000-4000-a000-000000000001', now(), 100, 'direct', 'cash', 'af000000-0000-4000-a000-000000000003',
             (select id from public.fuel_logs limit 1)) $$,
  '23514', null, 'an expense pays for one thing at most'
);
select is(
  pg_temp.affected($q$ update public.expenses set notes = 'x' where part_order_id = 'af000000-0000-4000-a000-000000000003' $q$),
  0::bigint, 'staff cannot change an expense someone else recorded'
);
select is(
  pg_temp.affected($q$ update public.expenses set notes = 'corregido' where ccf_number = 'CCF-9' $q$),
  1::bigint, 'but can correct their own'
);
select is(
  pg_temp.affected($q$ delete from public.expenses where ccf_number = 'CCF-9' $q$),
  0::bigint, 'staff cannot delete expenses'
);

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ insert into public.fund_transfers (org_id, sent_at, amount_cents, holder_name, source, account, transaction_ref)
     values ('a1000000-0000-4000-a000-000000000001', now(), 4000, 'Mecánico externo', 'company_account', 'Banco ****1', 'TRF-1') $$,
  'the owner sends money to someone outside the app, by name'
);
select throws_ok(
  $$ insert into public.fund_transfers (org_id, sent_at, amount_cents, holder_user_id, holder_name, source)
     values ('a1000000-0000-4000-a000-000000000001', now(), 4000, 'a0000000-0000-4000-a000-000000000002', 'Otro', 'cash') $$,
  '23514', null, 'money goes to a member or a name, not both'
);
select is(
  pg_temp.affected($q$ delete from public.expenses where ccf_number = 'CCF-9' $q$),
  1::bigint, 'the owner deletes an expense'
);
select lives_ok(
  $$ delete from public.maintenance_events where id = 'ae000000-0000-4000-a000-000000000002' $$,
  'deleting a repair that has a payment works'
);

select * from finish();
rollback;
