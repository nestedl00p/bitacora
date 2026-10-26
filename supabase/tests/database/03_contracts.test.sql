-- Phase 3: policy versioning, contract snapshots, machine availability and the importer.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed ids (supabase/seed.sql)
--   org A a1…01: owner a0…01, staff a0…02; policies Mejor tarifa a2…01 (default), Por día a2…02
--   Excavadora 4 a5…02 (Excavadoras, no category policy), Excavadora 2 a5…03 (category policy Por día)

create temporary table ids (k text primary key, id uuid);
grant all on ids to authenticated;

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';

-- ── Policies ──────────────────────────────────────────────────────────────────
insert into ids values ('policy', public.save_policy(
  'a1000000-0000-4000-a000-000000000001', null, 'Semanal',
  '{"schemaVersion":1,"name":"Semanal","rates":{"week":70000}}'));
select public.save_policy(
  'a1000000-0000-4000-a000-000000000001', (select id from ids where k = 'policy'), 'Semanal 2027',
  '{"schemaVersion":1,"name":"Semanal 2027","rates":{"week":72000}}');

select results_eq(
  $$ select p.name, v.version, (v.config -> 'rates' ->> 'week')::int
     from public.billing_policies p join public.billing_policy_versions v on v.id = p.current_version_id
     where p.id = (select id from ids where k = 'policy') $$,
  $$ values ('Semanal 2027', 2, 72000) $$,
  'saving a policy adds a version and makes it current'
);
select is(
  (select config -> 'rates' ->> 'week' from public.billing_policy_versions
   where policy_id = (select id from ids where k = 'policy') and version = 1),
  '70000', 'earlier versions are kept unchanged'
);

-- ── Creating and signing contracts (as staff) ─────────────────────────────────
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select throws_ok(
  $$ select public.save_policy('a1000000-0000-4000-a000-000000000001', null, 'Mía', '{"schemaVersion":1,"name":"x","rates":{"day":1}}') $$,
  '42501', null, 'staff cannot create policies'
);

insert into ids values ('c1', public.create_contract('a1000000-0000-4000-a000-000000000001', jsonb_build_object(
  'customer', jsonb_build_object('name', 'Constructora Nueva', 'phone_whatsapp', '+50371234567'),
  'start_at', now() - interval '2 days', 'end_at', now() + interval '10 days',
  'sign', true,
  'machines', jsonb_build_array(jsonb_build_object('machine_id', 'a5000000-0000-4000-a000-000000000002',
                                                   'rate_overrides', jsonb_build_object('day', 14000)))
)));

select results_eq(
  $$ select c.status::text, cu.name, c.policy_snapshot ->> 'name', cm.policy_snapshot is null, cm.rate_overrides ->> 'day', cm.on_rent_at = c.start_at
     from public.contracts c join public.customers cu on cu.id = c.customer_id
     join public.contract_machines cm on cm.contract_id = c.id
     where c.id = (select id from ids where k = 'c1') $$,
  $$ values ('active', 'Constructora Nueva', 'Mejor tarifa', true, '14000', true) $$,
  'create_contract creates the customer, snapshots the default policy and signs'
);
select is((select status::text from public.machines where id = 'a5000000-0000-4000-a000-000000000002'), 'rented',
          'a machine on an active contract is marked rented');

select throws_ok(
  $$ select public.create_contract('a1000000-0000-4000-a000-000000000001', jsonb_build_object(
       'customer_id', 'a6000000-0000-4000-a000-000000000002', 'start_at', now(), 'sign', true,
       'machines', jsonb_build_array(jsonb_build_object('machine_id', 'a5000000-0000-4000-a000-000000000002')))) $$,
  'P0001', 'machine Excavadora 4 is already on rent for those dates', 'a machine cannot be on two active contracts at once'
);

insert into ids values ('c2', public.create_contract('a1000000-0000-4000-a000-000000000001', jsonb_build_object(
  'customer_id', 'a6000000-0000-4000-a000-000000000002', 'start_at', '2030-01-01T00:00:00-06:00', 'end_at', '2030-01-20T00:00:00-06:00',
  'policy_id', 'a2000000-0000-4000-a000-000000000002',
  'machines', jsonb_build_array(
    jsonb_build_object('machine_id', 'a5000000-0000-4000-a000-000000000002'),
    jsonb_build_object('machine_id', 'a5000000-0000-4000-a000-000000000003'))
)));
select is((select status::text from public.contracts where id = (select id from ids where k = 'c2')), 'draft',
          'contracts are drafts unless signed');

-- ── Snapshots ─────────────────────────────────────────────────────────────────
-- Owner edits Por día while c2 is still a draft; signing picks up the new version.
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select public.save_policy('a1000000-0000-4000-a000-000000000001', 'a2000000-0000-4000-a000-000000000002', 'Por día',
  '{"schemaVersion":1,"name":"Por día","rates":{"day":16000},"cascade":false}');
select public.sign_contract((select id from ids where k = 'c2'));

select results_eq(
  $$ select c.status::text, c.policy_snapshot -> 'rates' ->> 'day', v.version
     from public.contracts c join public.billing_policy_versions v on v.id = c.policy_version_id
     where c.id = (select id from ids where k = 'c2') $$,
  $$ values ('active', '16000', 2) $$,
  'signing re-takes the snapshot from the current policy version'
);
select results_eq(
  $$ select m.name, cm.policy_snapshot ->> 'name'
     from public.contract_machines cm join public.machines m on m.id = cm.machine_id
     where cm.contract_id = (select id from ids where k = 'c1') or cm.contract_id = (select id from ids where k = 'c2')
     order by cm.contract_id = (select id from ids where k = 'c2'), m.name $$,
  $$ values ('Excavadora 4', null), ('Excavadora 2', null), ('Excavadora 4', null) $$,
  'no machine snapshot when the category policy is the contract policy'
);

insert into ids values ('c3', public.create_contract('a1000000-0000-4000-a000-000000000001', jsonb_build_object(
  'customer_id', 'a6000000-0000-4000-a000-000000000002', 'start_at', '2030-06-01T00:00:00-06:00', 'sign', true,
  'machines', jsonb_build_array(jsonb_build_object('machine_id', 'a5000000-0000-4000-a000-000000000003'))
)));
select is(
  (select policy_snapshot -> 'rates' ->> 'day' from public.contract_machines where contract_id = (select id from ids where k = 'c3')),
  '16000', 'a machine whose category has its own policy gets that policy snapshotted'
);

select throws_ok(
  $$ update public.contract_machines set policy_snapshot = null where contract_id = (select id from ids where k = 'c3') $$,
  'P0001', null, 'machine snapshots are frozen once signed'
);
select throws_ok(
  $$ select public.sign_contract((select id from ids where k = 'c3')) $$,
  'P0001', null, 'a signed contract cannot be signed again'
);

-- ── Adding, swapping and closing ──────────────────────────────────────────────
-- Swap Excavadora 4 for Excavadora 1 on c1.
insert into ids values ('swap', public.add_contract_machine(
  (select id from ids where k = 'c1'), 'a5000000-0000-4000-a000-000000000004', now(),
  (select id from public.contract_machines where contract_id = (select id from ids where k = 'c1'))
));
select results_eq(
  $$ select m.name, cm.off_rent_at = now(), cm.slot is not null, cm.rate_overrides ->> 'day'
     from public.contract_machines cm join public.machines m on m.id = cm.machine_id
     where cm.contract_id = (select id from ids where k = 'c1') order by cm.on_rent_at $$,
  $$ values ('Excavadora 4', true, true, '14000'), ('Excavadora 1', false, true, '14000') $$,
  'a swap takes the old machine off rent and keeps its rates'
);
select is(
  (select count(distinct slot) from public.contract_machines where contract_id = (select id from ids where k = 'c1')),
  1::bigint, 'swapped machines share a slot, so they are priced as one rental'
);
select is((select status::text from public.machines where id = 'a5000000-0000-4000-a000-000000000002'), 'available',
          'the swapped-out machine is available again');
select throws_ok(
  $$ select public.close_contract((select id from ids where k = 'c1'), now() - interval '3 days') $$,
  'P0001', null, 'a contract cannot end before a machine went on rent'
);
select lives_ok($$ select public.close_contract((select id from ids where k = 'c1'), now()) $$, 'an active contract can be closed');
select results_eq(
  $$ select c.status::text, bool_and(cm.off_rent_at = c.end_at)
     from public.contracts c join public.contract_machines cm on cm.contract_id = c.id
     where c.id = (select id from ids where k = 'c1') group by c.status $$,
  $$ values ('closed', true) $$,
  'closing takes every machine off rent'
);
select is((select status::text from public.machines where id = 'a5000000-0000-4000-a000-000000000002'), 'available',
          'a returned machine is available again');

-- ── Downtime drives machine status ────────────────────────────────────────────
insert into public.downtime_events (org_id, machine_id, started_at, reason_code)
values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000002', now(), 'repair');
select is((select status::text from public.machines where id = 'a5000000-0000-4000-a000-000000000002'), 'down',
          'an open downtime event marks the machine down');
update public.downtime_events set ended_at = now() where machine_id = 'a5000000-0000-4000-a000-000000000002' and ended_at is null;
select is((select status::text from public.machines where id = 'a5000000-0000-4000-a000-000000000002'), 'available',
          'closing the event frees it');

update public.machines set status = 'retired' where id = 'a5000000-0000-4000-a000-000000000004';
update public.machines set status = 'available' where id = 'a5000000-0000-4000-a000-000000000004';
select is((select status::text from public.machines where id = 'a5000000-0000-4000-a000-000000000004'), 'down',
          'a reactivated machine with an open downtime event comes back as down');

select throws_ok(
  $$ insert into public.machines (org_id, name) values ('a1000000-0000-4000-a000-000000000001', ' excavadora 3 ') $$,
  '23505', null, 'machine names are unique per org (ignoring case and spaces)'
);

-- ── Import ────────────────────────────────────────────────────────────────────
create temporary table import_payload as select $${
  "customers": [
    {"name": "CONSTRUCTORA EL ROBLE", "phone_whatsapp": "+50379999999"},
    {"name": "Alcaldía de Prueba", "tax_id": "0614-000000-000-0"}
  ],
  "machines": [
    {"name": "Excavadora 4", "serial": "IGNORADO"},
    {"name": "Excavadora 7", "serial": "PC130-0007", "category": "Excavadoras grandes"}
  ],
  "contracts": [
    {"customer": "Alcaldía de Prueba", "reference": "C-101", "start_at": "2026-03-02T00:00:00-06:00",
     "end_at": "2026-03-21T00:00:00-06:00", "status": "closed",
     "machines": [{"machine": "excavadora 7", "on_rent_at": "2026-03-02T00:00:00-06:00", "off_rent_at": "2026-03-21T00:00:00-06:00"}]},
    {"customer": "constructora el roble", "reference": "C-102", "start_at": "2031-01-04T00:00:00-06:00", "status": "active",
     "machines": [
       {"machine": "Excavadora 7", "on_rent_at": "2031-01-04T00:00:00-06:00", "rate_overrides": {"day": 20000}},
       {"machine": "Excavadora 4", "on_rent_at": "2031-01-04T00:00:00-06:00"}
     ]}
  ]
}$$::jsonb as p;
grant select on import_payload to authenticated;

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select public.import_schedule('a1000000-0000-4000-a000-000000000001', (select p from import_payload)) $$,
  '42501', null, 'staff cannot import'
);

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is(
  public.import_schedule('a1000000-0000-4000-a000-000000000001', (select p from import_payload)),
  '{"customers_created": 1, "customers_matched": 1, "machines_created": 1, "machines_matched": 1,
    "categories_created": 1, "contracts_created": 2, "contracts_skipped": 0}'::jsonb,
  'the import matches existing records by name and creates the rest'
);
select results_eq(
  $$ select phone_whatsapp from public.customers where id = 'a6000000-0000-4000-a000-000000000001' $$,
  $$ values ('+50370000001'::text) $$,
  'matched customers keep their existing data'
);
select results_eq(
  $$ select c.reference, c.status::text, count(cm.*), c.policy_snapshot ->> 'name'
     from public.contracts c join public.contract_machines cm on cm.contract_id = c.id
     where c.reference in ('C-101', 'C-102') group by c.id order by c.reference $$,
  $$ values ('C-101', 'closed', 1::bigint, 'Mejor tarifa'), ('C-102', 'active', 2::bigint, 'Mejor tarifa') $$,
  'imported contracts carry their machines and the default policy'
);
select is(
  public.import_schedule('a1000000-0000-4000-a000-000000000001', (select p from import_payload)) -> 'contracts_skipped',
  '2'::jsonb, 'importing the same file again creates no duplicate contracts'
);
select throws_ok(
  $$ select public.import_schedule('a1000000-0000-4000-a000-000000000001', $j${
       "contracts": [{"customer": "Ing. Martínez", "start_at": "2031-01-10T00:00:00-06:00", "status": "active",
                      "machines": [{"machine": "Excavadora 4", "on_rent_at": "2031-01-10T00:00:00-06:00"}]}]}$j$) $$,
  'P0001', 'machine Excavadora 4 is already on rent for those dates', 'an import that double-books a machine is refused'
);
select is((select count(*) from public.contracts where start_at = '2031-01-10T00:00:00-06:00'), 0::bigint,
          'a refused import leaves nothing behind');

-- ── Other orgs ────────────────────────────────────────────────────────────────
set local request.jwt.claims to '{"sub":"b0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.create_contract('a1000000-0000-4000-a000-000000000001', jsonb_build_object(
       'customer_id', 'a6000000-0000-4000-a000-000000000002', 'start_at', now(),
       'policy_id', 'a2000000-0000-4000-a000-000000000001',
       'machines', jsonb_build_array(jsonb_build_object('machine_id', 'a5000000-0000-4000-a000-000000000002')))) $$,
  'P0001', 'billing policy not found', 'another org cannot create contracts in org A'
);
select throws_ok(
  $$ select public.create_contract('b1000000-0000-4000-a000-000000000001', jsonb_build_object(
       'customer_id', 'a6000000-0000-4000-a000-000000000002', 'start_at', now(),
       'machines', jsonb_build_array(jsonb_build_object('machine_id', 'b5000000-0000-4000-a000-000000000001')))) $$,
  '23503', null, 'a contract cannot use another org''s customer'
);
select throws_ok(
  $$ select public.create_contract('b1000000-0000-4000-a000-000000000001', jsonb_build_object(
       'customer_id', 'b6000000-0000-4000-a000-000000000001', 'start_at', now() + interval '400 days',
       'machines', jsonb_build_array(jsonb_build_object('machine_id', 'a5000000-0000-4000-a000-000000000002')))) $$,
  '23503', null, 'a contract cannot use another org''s machine'
);
select throws_ok(
  $$ select public.import_schedule('a1000000-0000-4000-a000-000000000001', '{}') $$,
  '42501', null, 'another org cannot import into org A'
);
select throws_ok(
  $$ select public.save_policy('a1000000-0000-4000-a000-000000000001', 'a2000000-0000-4000-a000-000000000001', 'x',
       '{"schemaVersion":1,"name":"x","rates":{"day":1}}') $$,
  'P0002', null, 'another org cannot version org A''s policies'
);
select throws_ok(
  $$ select public.close_contract('a7000000-0000-4000-a000-000000000001', now()) $$,
  'P0001', null, 'another org cannot close org A''s contracts'
);

reset role;
select * from finish();
rollback;
