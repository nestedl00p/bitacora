-- Inspection report: checklist items and the machine's condition saved with the service, notes
-- on findings, findings closed by a later inspection or by hand, and reopened when that later
-- service is deleted.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed ids (supabase/seed.sql), org A: Excavadora 3 a5…01 in category a4…01.
-- Users: owner a0…01, staff a0…02; org B owner b0…01.

create temporary table ids (k text primary key, id uuid);
grant all on ids to authenticated, service_role;
create function pg_temp.id(k text) returns uuid language sql as $$ select id from ids where ids.k = id.k $$;
create function pg_temp.svc(p_at timestamptz, p_hours numeric, p_condition public.machine_condition, p_inspection jsonb) returns uuid
language sql as $$
  select public.record_service(
    p_org := 'a1000000-0000-4000-a000-000000000001', p_machine := 'a5000000-0000-4000-a000-000000000001',
    p_schedule := (select id from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001' and interval_hours = 250),
    p_performed_at := p_at, p_hour_meter := p_hours, p_cost_cents := 0,
    p_condition := p_condition, p_inspection := p_inspection)
$$;
create function pg_temp.finding(p_event uuid, p_item text) returns public.inspection_items
language sql as $$ select * from public.inspection_items where maintenance_event_id = p_event and item = p_item $$;

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

-- ── Recording ─────────────────────────────────────────────────────────────────
insert into ids select 's1', pg_temp.svc('2031-02-01 09:00-06', 4400, 'restricted', $$[
  {"item": "bucket", "rating": "attention", "note": "Juego en el pin principal"},
  {"item": "air_conditioning", "rating": "failed", "note": "No enfría"},
  {"item": "engine_oil", "rating": "good"},
  {"item": "tires", "rating": "na", "note": "   "}
]$$);
select is((select condition from public.maintenance_events where id = pg_temp.id('s1')), 'restricted'::public.machine_condition, 'the condition is saved with the service');
select is((select count(*) from public.inspection_items where maintenance_event_id = pg_temp.id('s1')), 4::bigint, 'every rated item is saved');
select is((pg_temp.finding(pg_temp.id('s1'), 'tires')).note, null, 'a blank note is saved as none');
select is(
  (select count(*) from public.inspection_items where machine_id = 'a5000000-0000-4000-a000-000000000001' and rating in ('attention', 'failed') and resolved_at is null),
  2::bigint, 'attention and failed items are open findings'
);
select lives_ok(
  $$ select pg_temp.svc('2031-02-02 09:00-06', 4410, 'operational', '[{"item": "hoses", "rating": "attention", "note": "Reseca"}]') $$,
  'a machine with open findings can be recorded operational'
);
select throws_ok(
  $$ select pg_temp.svc('2031-02-03 09:00-06', 4420, 'operational', '[{"item": "belts", "rating": "failed"}]') $$,
  '23514', null, 'a finding needs a note'
);
select throws_ok(
  $$ select pg_temp.svc('2031-02-03 09:00-06', 4420, 'operational', '[{"item": "Bucket!", "rating": "good"}]') $$,
  '23514', null, 'item keys are checked'
);

-- ── Closed by a later inspection, not an earlier one ─────────────────────────
insert into ids select 's0', pg_temp.svc('2031-01-15 09:00-06', 4300, 'operational', '[{"item": "bucket", "rating": "good"}]');
select is((pg_temp.finding(pg_temp.id('s1'), 'bucket')).resolved_at, null, 'a service entered late for an earlier date leaves later findings open');

insert into ids select 's2', pg_temp.svc('2031-03-01 09:00-06', 4650, 'operational', '[{"item": "bucket", "rating": "good"}]');
select results_eq(
  $$ select resolved_at, resolved_by_event, resolved_by from public.inspection_items where id = (pg_temp.finding(pg_temp.id('s1'), 'bucket')).id $$,
  $$ values ('2031-03-01 09:00-06'::timestamptz, pg_temp.id('s2'), null::uuid) $$,
  'checking the item again closes the earlier finding'
);
select is((pg_temp.finding(pg_temp.id('s1'), 'air_conditioning')).resolved_at, null, 'other findings stay open');

-- ── Resolved by hand ──────────────────────────────────────────────────────────
update public.inspection_items set resolved_at = '2031-03-02 10:00-06', resolution_note = 'Se cargó gas'
  where id = (pg_temp.finding(pg_temp.id('s1'), 'air_conditioning')).id;
select results_eq(
  $$ select resolved_by, resolution_note from public.inspection_items where id = (pg_temp.finding(pg_temp.id('s1'), 'air_conditioning')).id $$,
  $$ values ('a0000000-0000-4000-a000-000000000002'::uuid, 'Se cargó gas') $$,
  'resolving by hand records who did it'
);
select throws_ok(
  $$ update public.inspection_items set rating = 'good' where id = (pg_temp.finding(pg_temp.id('s1'), 'bucket')).id $$,
  'P0001', null, 'the checklist stays as recorded'
);
update public.inspection_items set resolved_by = 'a0000000-0000-4000-a000-000000000001' where id = (pg_temp.finding(pg_temp.id('s1'), 'air_conditioning')).id;
select is(
  (pg_temp.finding(pg_temp.id('s1'), 'air_conditioning')).resolved_by,
  'a0000000-0000-4000-a000-000000000002'::uuid, 'who resolved it cannot be rewritten'
);
select throws_ok(
  $$ update public.inspection_items set resolved_at = now() where id = (pg_temp.finding(pg_temp.id('s1'), 'engine_oil')).id $$,
  '23514', null, 'only findings are resolved'
);
delete from public.inspection_items where maintenance_event_id = pg_temp.id('s1');
select is((select count(*) from public.inspection_items where maintenance_event_id = pg_temp.id('s1')), 4::bigint, 'staff cannot delete checklist items');

-- ── Other orgs ────────────────────────────────────────────────────────────────
set local request.jwt.claims to '{"sub":"b0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select is((select count(*) from public.inspection_items where org_id = 'a1000000-0000-4000-a000-000000000001'), 0::bigint, 'another org sees none of these inspections');

-- ── Deleting the later service reopens what it closed ─────────────────────────
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select lives_ok($$ delete from public.maintenance_events where id = pg_temp.id('s2') $$, 'the owner deletes the later service');
select results_eq(
  $$ select resolved_at, resolved_by_event from public.inspection_items where id = (pg_temp.finding(pg_temp.id('s1'), 'bucket')).id $$,
  $$ values (null::timestamptz, null::uuid) $$,
  'and the finding it closed is open again'
);
select lives_ok($$ delete from public.maintenance_events where id = pg_temp.id('s1') $$, 'deleting a service with an inspection');
select is((select count(*) from public.inspection_items where maintenance_event_id = pg_temp.id('s1')), 0::bigint, 'takes its checklist with it');

select * from finish();
rollback;
