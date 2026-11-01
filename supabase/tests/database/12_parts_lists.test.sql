-- Parts lists per service level (the owner's) and cross-references between part numbers (anyone's).
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed ids (supabase/seed.sql), org A: category a4…01, Filtro de aceite ad…01, Aceite 15W-40 ad…02,
-- Manguera ad…03. Users: owner a0…01, staff a0…02.
create function pg_temp.level(h int) returns uuid language sql as $$
  select id from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001' and interval_hours = h
$$;
grant execute on function pg_temp.level(int) to authenticated;

set local role authenticated;

-- ── Lists are the owner's ─────────────────────────────────────────────────────
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
select is((select count(*) from public.schedule_parts where schedule_id = pg_temp.level(250)), 2::bigint, 'staff read the 250 h list');
select throws_ok(
  $$ insert into public.schedule_parts (org_id, schedule_id, part_id, quantity)
     values ('a1000000-0000-4000-a000-000000000001', pg_temp.level(500), 'ad000000-0000-4000-a000-000000000003', 1) $$,
  '42501', null, 'staff cannot change a list'
);

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ insert into public.schedule_parts (org_id, schedule_id, part_id, quantity)
     values ('a1000000-0000-4000-a000-000000000001', pg_temp.level(500), 'ad000000-0000-4000-a000-000000000003', 1) $$,
  'the owner adds a part to the 500 h list'
);
select throws_ok(
  $$ insert into public.schedule_parts (org_id, schedule_id, part_id, quantity)
     values ('a1000000-0000-4000-a000-000000000001', pg_temp.level(500), 'ad000000-0000-4000-a000-000000000003', 2) $$,
  '23505', null, 'a part is on a level once'
);
select throws_ok(
  $$ insert into public.schedule_parts (org_id, schedule_id, part_id, quantity)
     values ('a1000000-0000-4000-a000-000000000001', pg_temp.level(1000), 'ad000000-0000-4000-a000-000000000003', 0) $$,
  '23514', null, 'with a quantity'
);
select throws_ok(
  $$ insert into public.schedule_parts (org_id, schedule_id, part_id, quantity)
     values ('a1000000-0000-4000-a000-000000000001', pg_temp.level(1000), 'bd000000-0000-4000-a000-000000000001', 1) $$,
  '23503', null, 'only the org''s own parts'
);

-- ── Cross-references ──────────────────────────────────────────────────────────
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
select lives_ok(
  $$ insert into public.part_cross_refs (org_id, part_id, brand, number)
     values ('a1000000-0000-4000-a000-000000000001', 'ad000000-0000-4000-a000-000000000003', 'Gates', 'G2 12') $$,
  'staff add a cross-reference'
);
select throws_ok(
  $$ insert into public.part_cross_refs (org_id, part_id, brand, number)
     values ('a1000000-0000-4000-a000-000000000001', 'ad000000-0000-4000-a000-000000000003', ' gates', 'g212') $$,
  '23505', null, 'the same number for the same maker is refused, ignoring case and spaces'
);
select is(
  (select p.name from public.part_cross_refs r join public.parts p on p.id = r.part_id
   where r.org_id = 'a1000000-0000-4000-a000-000000000001' and upper(replace(r.number, ' ', '')) = 'P551808'),
  'Filtro de aceite', 'a part is found by another maker''s number'
);
select lives_ok(
  $$ delete from public.part_cross_refs where number = 'G2 12' $$,
  'staff remove a cross-reference'
);
select is((select count(*) from public.part_cross_refs where number = 'G2 12'), 0::bigint, 'and it''s gone');

select * from finish();
rollback;
