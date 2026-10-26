-- Phase 5: hour-meter readings, flags, maintenance schedules and the QR reading report.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed ids (supabase/seed.sql)
--   Retro 3 a5…01: readings 4210 → 4262.5, last service 4020 h (category 250 h → due at 4270)
--   Retro 5 a5…02: 2100 then 2095 (flagged decreased)
--   Excavadora A b5…01: 900 h, last service 700 h

create temporary table ids (k text primary key, id uuid, t text);
grant all on ids to authenticated, service_role;
insert into ids (k, t) select 'retro3', qr_token from public.machines where id = 'a5000000-0000-4000-a000-000000000001';
insert into ids (k, t) select 'retro5', qr_token from public.machines where id = 'a5000000-0000-4000-a000-000000000002';
create function pg_temp.tok(k text) returns text language sql as $$ select t from ids where ids.k = tok.k $$;

-- ── Seeded flags and schedules ────────────────────────────────────────────────
select is(
  (select flags from public.usage_readings
    where machine_id = 'a5000000-0000-4000-a000-000000000002' order by read_at desc, id desc limit 1),
  '{decreased}', 'a meter that went backwards is flagged, not rejected'
);
select is(
  (select array_agg(interval_hours::integer order by interval_hours) from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001'),
  '{250,500,1000,4000}'::integer[], 'each category is seeded with the 250/500/1000/4000 h ladder'
);

-- ── Dashboard write ───────────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select lives_ok(
  $$ insert into public.usage_readings (org_id, machine_id, kind, read_at, hour_meter, source)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
             'shift_start', '2026-10-14 18:00-06', 4300, 'dashboard') $$,
  'staff can log a reading from the dashboard'
);
select results_eq(
  $$ select contract_id, recorded_by, 'impossible_jump' = any(flags)
     from public.usage_readings where read_at = '2026-10-14 18:00-06' $$,
  $$ values ('a7000000-0000-4000-a000-000000000001'::uuid, 'a0000000-0000-4000-a000-000000000002'::uuid, true) $$,
  'the reading gets the contract, the person, and an impossible-jump flag (37 h in one wall-clock hour)'
);

select lives_ok(
  $$ insert into public.maintenance_events (org_id, machine_id, schedule_id, performed_at, hour_meter, cost_cents)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
             (select id from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001' and interval_hours = 250),
             '2031-01-10 09:00-06', 4300, 5000) $$,
  'staff can record a service'
);

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ insert into public.maintenance_schedules (org_id, category_id, name, interval_hours)
     values ('a1000000-0000-4000-a000-000000000001', 'a4000000-0000-4000-a000-000000000001', 'Filtros', 500) $$,
  '42501', null, 'staff cannot add schedules'
);

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ insert into public.maintenance_schedules (org_id, machine_id, name, interval_hours, due_soon_hours)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'Servicio 500 h', 500, 50) $$,
  'the owner can add a machine-level schedule'
);
select lives_ok(
  $$ update public.orgs set photo_check = true where id = 'a1000000-0000-4000-a000-000000000001' $$,
  'the owner can turn the photo check on'
);

set local request.jwt.claims to '{"sub":"b0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is(
  (select count(*) from public.maintenance_schedules),
  4::bigint, 'org B only sees its own schedules (its category''s ladder)'
);
select throws_ok(
  $$ insert into public.usage_readings (org_id, machine_id, kind, read_at, hour_meter)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
             'manual', now(), 1) $$,
  '42501', null, 'another org cannot write org A readings'
);

-- ── QR reporter ───────────────────────────────────────────────────────────────
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';

insert into ids (k, id) values ('r-start', gen_random_uuid()), ('r-end', gen_random_uuid());
select results_eq(
  $$ select r ->> 'ok', r ->> 'result', (r ->> 'hour_meter')::numeric, r ->> 'reading_kind',
            (r ->> 'read_at')::timestamptz = now() - interval '2 hours'
     from public.qr_report(pg_temp.tok('retro3'), '2580', '10.0.0.4',
       jsonb_build_object('id', (select id from ids where k = 'r-start'), 'kind', 'reading',
                          'reading_kind', 'shift_start', 'hour_meter', 4305.5,
                          'at', now() - interval '2 hours')) r $$,
  $$ values ('true', 'recorded', 4305.5, 'shift_start', true) $$,
  'an offline shift-start reading keeps the device time'
);
select results_eq(
  $$ select kind::text, recorded_by, received_at = now(), source::text, contract_id
     from public.usage_readings
     where machine_id = 'a5000000-0000-4000-a000-000000000001' and hour_meter = 4305.5 $$,
  $$ values ('shift_start', 'a0000000-0000-4000-a000-000000000002'::uuid, true, 'qr',
             'a7000000-0000-4000-a000-000000000001'::uuid) $$,
  'the reading records who, when it arrived, and the contract'
);
select is(
  public.qr_report(pg_temp.tok('retro3'), '2580', '10.0.0.4',
    jsonb_build_object('id', (select id from ids where k = 'r-start'), 'kind', 'reading',
                       'reading_kind', 'shift_start', 'hour_meter', 4305.5, 'at', now())) ->> 'duplicate',
  'true', 'resending the same reading is answered, not applied twice'
);
select lives_ok(
  $$ select public.qr_attach_photo((select id from ids where k = 'r-start'),
       'a1000000-0000-4000-a000-000000000001/a5000000-0000-4000-a000-000000000001/x.jpg') $$,
  'the route can attach the uploaded photo'
);
select is(
  (select photo_path from public.usage_readings
    where machine_id = 'a5000000-0000-4000-a000-000000000001' and hour_meter = 4305.5),
  'a1000000-0000-4000-a000-000000000001/a5000000-0000-4000-a000-000000000001/x.jpg',
  'the photo is on the reading'
);

select is(
  public.qr_report(pg_temp.tok('retro5'), '2580', '10.0.0.4',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'reading', 'reading_kind', 'shift_end',
                       'hour_meter', 100, 'at', now())) ->> 'result',
  'recorded', 'a reading that goes backwards is still saved'
);
select ok(
  (select 'decreased' = any(flags) from public.usage_readings
    where machine_id = 'a5000000-0000-4000-a000-000000000002' order by read_at desc, id desc limit 1),
  'the backwards reading is flagged decreased'
);

select is(
  public.qr_machine(pg_temp.tok('retro3')) -> 'last_reading' ->> 'hour_meter',
  '4305.5', 'the QR page shows the last hour meter'
);
select is(
  public.qr_report(pg_temp.tok('retro5'), '2580', '10.0.0.4',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'reading', 'at', now())) ->> 'error',
  'invalid', 'a reading without a meter value is refused'
);

-- Photo check: mismatch flags the reading; the typed value stays.
select lives_ok(
  $$ select public.qr_photo_check((select id from ids where k = 'r-start'),
       '{"hourMeter": 4300, "confidence": "high", "warningLights": [], "fuelLevelPct": null,
         "notes": "", "verification": "mismatch", "model": "claude-haiku-5-5"}'::jsonb) $$,
  'the photo check can flag a mismatch'
);
select ok(
  (select 'photo_mismatch' = any(flags) from public.usage_readings
    where machine_id = 'a5000000-0000-4000-a000-000000000001' and hour_meter = 4305.5),
  'a confident mismatch is flagged; the typed 4305.5 is kept'
);

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
select throws_ok(
  $$ select public.qr_photo_check('00000000-0000-4000-a000-000000000001', '{}') $$,
  '42501', null, 'signed-in users cannot call the photo check'
);

-- ── Review and photo-check fields ─────────────────────────────────────────────
update public.usage_readings set reviewed_at = now(), flags = '{}', photo_check = '{"verification": "match"}'
  where machine_id = 'a5000000-0000-4000-a000-000000000001' and hour_meter = 4305.5;
select results_eq(
  $$ select reviewed_at is null, 'photo_mismatch' = any(flags), photo_check ->> 'verification'
     from public.usage_readings where machine_id = 'a5000000-0000-4000-a000-000000000001' and hour_meter = 4305.5 $$,
  $$ values (true, true, 'mismatch') $$,
  'staff cannot mark a reading reviewed, clear the photo mismatch or rewrite the photo check'
);

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
update public.usage_readings set reviewed_at = now()
  where machine_id = 'a5000000-0000-4000-a000-000000000001' and hour_meter = 4305.5;
select ok(
  (select reviewed_at is not null from public.usage_readings
    where machine_id = 'a5000000-0000-4000-a000-000000000001' and hour_meter = 4305.5),
  'the owner marks it reviewed'
);

-- ── Recording a service ───────────────────────────────────────────────────────
insert into public.downtime_events (org_id, machine_id, started_at, ended_at, reason_code, source)
  values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
          '2031-03-01 10:00-06', '2031-03-01 12:00-06', 'repair', 'dashboard');
insert into ids (k, id) select 'services', null;
update ids set t = (select count(*)::text from public.maintenance_events) where k = 'services';
select throws_ok(
  $$ select public.record_service('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
       (select id from public.maintenance_schedules where name = 'Servicio 500 h' and machine_id = 'a5000000-0000-4000-a000-000000000001'), '2031-03-01 09:00-06', 4400,
       null, null, '2031-03-01 11:00-06', '2031-03-01 13:00-06') $$,
  null, null, 'a service whose downtime overlaps another stop is refused'
);
select is(
  (select count(*)::text from public.maintenance_events), (select t from ids where k = 'services'),
  'and the service is not left behind'
);
select throws_ok(
  $$ select public.record_service('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
       (select id from public.maintenance_schedules where name = 'Servicio 500 h' and machine_id = 'a5000000-0000-4000-a000-000000000001'), '2031-03-02 09:00-06', 4400,
       null, null, '2031-03-02 11:00-06', '2031-03-02 11:00-06') $$,
  '23514', null, 'a downtime that ends when it starts is refused'
);
select lives_ok(
  $$ select public.record_service('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
       (select id from public.maintenance_schedules where name = 'Servicio 500 h' and machine_id = 'a5000000-0000-4000-a000-000000000001'), '2031-03-03 09:00-06', 4400.04,
       'Cambio de aceite', 12000, '2031-03-03 08:00-06', '2031-03-03 11:00-06') $$,
  'a service with its downtime is recorded'
);
select results_eq(
  $$ select e.hour_meter, e.cost_cents, d.reason_code
     from public.maintenance_events e
     join public.downtime_events d on d.machine_id = e.machine_id and d.started_at = '2031-03-03 08:00-06'
     where e.performed_at = '2031-03-03 09:00-06' $$,
  $$ values (4400.0::numeric(10, 1), 12000, 'maintenance') $$,
  'both rows are saved, the downtime as maintenance'
);

select lives_ok(
  $$ delete from public.maintenance_schedules where name = 'Servicio 500 h' and machine_id = 'a5000000-0000-4000-a000-000000000001' $$,
  'a schedule with recorded services can be deleted'
);
select is(
  (select schedule_id from public.maintenance_events where performed_at = '2031-03-03 09:00-06'),
  null, 'its services stay, without a schedule'
);

-- ── Points for the service-due math ───────────────────────────────────────────
select is(
  (select count(*) from public.meter_points('a1000000-0000-4000-a000-000000000001', '2100-01-01', 'a5000000-0000-4000-a000-000000000001')),
  2::bigint, 'without recent readings, only the first and latest are returned'
);
insert into public.usage_readings (org_id, machine_id, kind, read_at, hour_meter)
  values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'meter_reset', now() - interval '1 hour', 0),
         ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'shift_end', now() - interval '30 minutes', 0.5);
select results_eq(
  $$ select hour_meter, kind::text from public.meter_points('a1000000-0000-4000-a000-000000000001', '2100-01-01', 'a5000000-0000-4000-a000-000000000001') $$,
  $$ values (4210.0::numeric, 'shift_start'), (4305.5, 'shift_start'), (0.0, 'meter_reset'), (0.5, 'shift_end') $$,
  'a meter replacement comes with the reading before it'
);
select is(
  (select count(*) from public.meter_points('a1000000-0000-4000-a000-000000000001', '2000-01-01', 'a5000000-0000-4000-a000-000000000001')),
  (select count(*) from public.usage_readings where machine_id = 'a5000000-0000-4000-a000-000000000001'),
  'everything in the window is returned'
);
set local request.jwt.claims to '{"sub":"b0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is(
  (select count(*) from public.meter_points('a1000000-0000-4000-a000-000000000001', now() - interval '14 days')),
  0::bigint, 'another org gets no points'
);

-- ── Readings follow the contract ──────────────────────────────────────────────
reset role;
set local request.jwt.claims to '{"role":"service_role"}';
update public.contracts set status = 'draft' where id = 'a7000000-0000-4000-a000-000000000002';
insert into public.usage_readings (org_id, machine_id, kind, read_at, hour_meter)
  values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000003', 'shift_start', '2026-10-13 07:00-06', 1500);
select is(
  (select contract_id from public.usage_readings where machine_id = 'a5000000-0000-4000-a000-000000000003' and hour_meter = 1500),
  null, 'a reading during a draft contract is not on it yet'
);
update public.contracts set status = 'active' where id = 'a7000000-0000-4000-a000-000000000002';
select is(
  (select contract_id from public.usage_readings where machine_id = 'a5000000-0000-4000-a000-000000000003' and hour_meter = 1500),
  'a7000000-0000-4000-a000-000000000002'::uuid, 'activating the contract links it'
);

update public.contract_machines set on_rent_at = '2026-10-06 07:00-06'
  where contract_id = 'a7000000-0000-4000-a000-000000000001';
select is(
  (select count(*) from public.usage_readings
    where machine_id = 'a5000000-0000-4000-a000-000000000001' and contract_id is null and read_at < '2026-10-06 07:00-06'),
  2::bigint, 'moving the rental start later unlinks the readings before it'
);
update public.contract_machines set on_rent_at = '2026-10-05 08:00-06'
  where contract_id = 'a7000000-0000-4000-a000-000000000001';
select is(
  (select count(*) from public.usage_readings
    where machine_id = 'a5000000-0000-4000-a000-000000000001' and contract_id is null and read_at >= '2026-10-05 08:00-06'),
  0::bigint, 'and moving it back links them again'
);

reset role;
select * from finish();
rollback;
