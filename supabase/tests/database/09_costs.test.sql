-- Machine costs: required service cost, repairs with parts from stock, part orders, fuel from the
-- QR page, and income entered by hand.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed ids (supabase/seed.sql), org A:
--   Excavadora 3 a5…01, Excavadora 1 a5…04 (open "parts" stop, waiting for a water pump)
--   Filtro de aceite ad…01: 3 on hand at $12.50 · Manguera ad…03: 1 on hand at $68.00
--   Bomba de agua ad…04: 0 on hand, 1 on order (af…03)

create temporary table ids (k text primary key, id uuid, t text);
grant all on ids to authenticated, service_role;
insert into ids (k, t) select 'exc3', qr_token from public.machines where id = 'a5000000-0000-4000-a000-000000000001';
create function pg_temp.tok(k text) returns text language sql as $$ select t from ids where ids.k = tok.k $$;
create function pg_temp.on_hand(p uuid) returns numeric language sql as $$ select on_hand from public.part_stock where part_id = p $$;

-- ── Seeded stock ──────────────────────────────────────────────────────────────
select results_eq(
  $$ select on_hand, on_order, avg_cost_cents from public.part_stock where part_id = 'ad000000-0000-4000-a000-000000000001' $$,
  $$ values (3.00::numeric, 0::numeric, 1250) $$,
  'stock is received minus used, at the average received cost'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

-- ── Cost is required ──────────────────────────────────────────────────────────
select throws_ok(
  $$ insert into public.maintenance_events (org_id, machine_id, schedule_id, performed_at, hour_meter)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
             (select id from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001' and interval_hours = 250),
             '2031-01-10 09:00-06', 4300) $$,
  '23514', null, 'a service without a cost is refused'
);
select throws_ok(
  $$ select public.record_service('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
       (select id from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001' and interval_hours = 250),
       '2031-01-10 09:00-06', 4300) $$,
  '23514', null, 'record_service also needs the cost'
);
select throws_ok(
  $$ insert into public.maintenance_events (org_id, machine_id, kind, schedule_id, performed_at, hour_meter, cost_cents)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'repair',
             (select id from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001' and interval_hours = 250),
             '2031-01-10 09:00-06', 4300, 100) $$,
  '23514', null, 'a repair does not reset a service schedule'
);

-- ── A repair with parts ───────────────────────────────────────────────────────
insert into ids (k, id) select 'repair', public.record_service(
  'a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000004', null,
  '2031-01-12 15:00-06', 1500, 'Cambio de filtro', 8000, null, null, 'repair',
  (select id from public.downtime_events where machine_id = 'a5000000-0000-4000-a000-000000000004' and ended_at is null),
  true, '[{"part_id": "ad000000-0000-4000-a000-000000000001", "quantity": 2}]');
select results_eq(
  $$ select kind::text, schedule_id, cost_cents, downtime_event_id is not null
     from public.maintenance_events where id = (select id from ids where k = 'repair') $$,
  $$ values ('repair', null::uuid, 8000, true) $$,
  'the repair is saved with its cost and the stop it fixed'
);
select is(
  (select ended_at from public.downtime_events where machine_id = 'a5000000-0000-4000-a000-000000000004' and reason_code = 'parts'),
  '2031-01-12 15:00-06'::timestamptz, 'the stop is closed when the repair ends'
);
select results_eq(
  $$ select quantity, unit_cost_cents from public.part_usages where maintenance_event_id = (select id from ids where k = 'repair') $$,
  $$ values (2.00::numeric, 1250) $$,
  'the parts are priced at the average stock cost'
);
select is(pg_temp.on_hand('ad000000-0000-4000-a000-000000000001'), 1.00::numeric, 'and taken out of stock');

select throws_ok(
  $$ select public.record_service('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', null,
       '2031-01-13 09:00-06', 4400, null, 0, null, null, 'repair', null, false,
       '[{"part_id": "ad000000-0000-4000-a000-000000000004", "quantity": 1}]') $$,
  'P0001', null, 'a part that is not in stock cannot be used'
);
select is(
  (select count(*) from public.maintenance_events where performed_at = '2031-01-13 09:00-06'), 0::bigint,
  'and the repair is not left behind'
);
select throws_ok(
  $$ update public.part_usages set quantity = 50 where maintenance_event_id = (select id from ids where k = 'repair') $$,
  'P0001', null, 'a usage cannot be raised above what is in stock'
);

-- ── Orders ────────────────────────────────────────────────────────────────────
insert into ids (k, id) values ('order', gen_random_uuid());
insert into public.part_orders (id, org_id, supplier) values ((select id from ids where k = 'order'), 'a1000000-0000-4000-a000-000000000001', 'Prueba');
select throws_ok(
  $$ select public.receive_part_order((select id from ids where k = 'order')) $$,
  'P0001', null, 'an empty order cannot be received'
);
insert into public.part_order_lines (org_id, order_id, part_id, quantity, unit_cost_cents)
  values ('a1000000-0000-4000-a000-000000000001', (select id from ids where k = 'order'), 'ad000000-0000-4000-a000-000000000001', 3, 1550);
select is(
  (select on_order from public.part_stock where part_id = 'ad000000-0000-4000-a000-000000000001'), 3.00::numeric,
  'a pending order counts as on order'
);
select lives_ok($$ select public.receive_part_order((select id from ids where k = 'order')) $$, 'staff receive an order');
select results_eq(
  $$ select on_hand, on_order, avg_cost_cents from public.part_stock where part_id = 'ad000000-0000-4000-a000-000000000001' $$,
  $$ values (4.00::numeric, 0::numeric, 1379) $$,
  'received parts go into stock and the average cost moves'
);
select throws_ok(
  $$ update public.part_order_lines set quantity = 30 where order_id = (select id from ids where k = 'order') $$,
  'P0001', null, 'a received order''s lines are final'
);
select throws_ok(
  $$ update public.part_orders set status = 'ordered', received_at = null where id = (select id from ids where k = 'order') $$,
  'P0001', null, 'a received order cannot go back to pending'
);

-- ── Fuel from the QR page ─────────────────────────────────────────────────────
reset role;
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
insert into ids (k, id) values ('fuel', gen_random_uuid());
select results_eq(
  $$ select r ->> 'ok', r ->> 'result', (r ->> 'liters')::numeric, (r ->> 'hour_meter')::numeric
     from public.qr_report(pg_temp.tok('exc3'), '2580', '10.0.0.4',
       jsonb_build_object('id', (select id from ids where k = 'fuel'), 'kind', 'fuel', 'liters', 80.456,
                          'hour_meter', 4300, 'at', now() - interval '1 hour')) r $$,
  $$ values ('true', 'fueled', 80.46, 4300.0) $$,
  'an operator logs a fill from the QR page'
);
select results_eq(
  $$ select source::text, recorded_by, cost_cents from public.fuel_logs
     where machine_id = 'a5000000-0000-4000-a000-000000000001' and hour_meter = 4300 $$,
  $$ values ('qr', 'a0000000-0000-4000-a000-000000000002'::uuid, null::integer) $$,
  'the fill records who, from the QR page, without a cost'
);
select is(
  public.qr_report(pg_temp.tok('exc3'), '2580', '10.0.0.4',
    jsonb_build_object('id', (select id from ids where k = 'fuel'), 'kind', 'fuel', 'liters', 80, 'at', now())) ->> 'duplicate',
  'true', 'resending the same fill is not applied twice'
);
select is(
  public.qr_report(pg_temp.tok('exc3'), '2580', '10.0.0.4',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'fuel', 'liters', 0, 'at', now())) ->> 'error',
  'invalid', 'a fill needs liters'
);

-- ── Income is the owner's ─────────────────────────────────────────────────────
reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
select is((select count(*) from public.machine_income), 0::bigint, 'staff cannot read income');
select throws_ok(
  $$ insert into public.machine_income (org_id, machine_id, month, amount_cents)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000002', '2031-01-01', 100) $$,
  '42501', null, 'staff cannot enter income'
);

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select cmp_ok((select count(*) from public.machine_income), '>', 0::bigint, 'the owner reads income');
select throws_ok(
  $$ insert into public.machine_income (org_id, machine_id, month, amount_cents)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000002', '2031-01-15', 100) $$,
  '23514', null, 'income is entered per month'
);

-- Deleting the repair puts its parts back.
select lives_ok($$ delete from public.maintenance_events where id = (select id from ids where k = 'repair') $$, 'the owner deletes a repair');
select is(pg_temp.on_hand('ad000000-0000-4000-a000-000000000001'), 6.00::numeric, 'and its parts return to stock');
select throws_ok(
  $$ delete from public.part_orders where id = (select id from ids where k = 'order') $$,
  'P0001', null, 'a received order cannot be deleted'
);

select * from finish();
rollback;
