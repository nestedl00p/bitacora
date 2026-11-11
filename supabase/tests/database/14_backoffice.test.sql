-- The backoffice: service role only, and what it does is audited as the admin who did it.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed (supabase/seed.sql): org A (a1…01, Flota) with Carlos (owner a0…01) and Miguel (a0…02);
-- org B (b1…01, Básico: 2 users) with Ana (owner b0…01).

-- ── Signed-in users can't reach any of it ─────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';

select throws_ok(
  $$select * from public.admin_org_stats()$$, '42501', null, 'an owner can''t read every company''s numbers');
select throws_ok(
  $$select * from public.admin_org_members('b1000000-0000-4000-a000-000000000001')$$, '42501', null,
  'nor another company''s people and emails');
select throws_ok(
  $$select public.admin_update_org('admin:x@y.z', 'a1000000-0000-4000-a000-000000000001', 'X', 'custom', 'America/El_Salvador', 'l')$$,
  '42501', null, 'nor move their own company to another plan');
select throws_ok(
  $$select public.admin_set_org_suspended('admin:x@y.z', 'a1000000-0000-4000-a000-000000000001', false)$$,
  '42501', null, 'nor lift a suspension');
select throws_ok(
  $$select public.admin_create_org('admin:x@y.z', 'X', 'a0000000-0000-4000-a000-000000000001', 'C', 'custom', 'America/El_Salvador', 'l')$$,
  '42501', null, 'nor create a company on any plan');
select throws_ok($$select * from private.org_backoffice$$, '42501', null, 'nor read the backoffice notes');
select throws_ok(
  $$select * from public.admin_org_backoffice('a1000000-0000-4000-a000-000000000001')$$, '42501', null,
  'not even their own company''s');
select throws_ok(
  $$update public.orgs set suspended_at = null where id = 'a1000000-0000-4000-a000-000000000001'$$,
  '42501', null, 'nor write suspended_at directly');

reset role;

-- ── Onboarding ────────────────────────────────────────────────────────────────
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';

create temp table made as
  select public.admin_create_org(
    'admin:ops@bitacora.test', '  Grúas Nuevas  ', 'a0000000-0000-4000-a000-000000000002', 'Miguel',
    'pro', 'America/Guatemala', 'gal',
    '[{"name":"Mejor tarifa","preset_id":"mejor_tarifa","config":{},"is_default":true},{"name":"Otra","preset_id":"otra","config":{}}]'::jsonb,
    '+503 7000 0000', 'Viene referido') as id;

select is(
  (select row(name, plan_id, timezone, fuel_unit)::text from public.orgs where id = (select id from made)),
  row('Grúas Nuevas'::text, 'pro'::text, 'America/Guatemala'::text, 'gal'::text)::text,
  'the company starts with its name trimmed and the plan, time zone and fuel unit chosen');
select is(
  (select row(user_id, role, display_name)::text from public.org_members where org_id = (select id from made)),
  row('a0000000-0000-4000-a000-000000000002'::uuid, 'owner'::public.member_role, 'Miguel'::text)::text,
  'with the given person as its owner');
select is((select count(*) from public.billing_policies where org_id = (select id from made)), 2::bigint, 'the starting policies');
select ok(
  (select default_policy_id is not null from public.orgs where id = (select id from made)), 'one of them the default');
select ok((select count(*) > 0 from public.holidays where org_id = (select id from made)), 'and the holidays');
select is(
  (select row(contact_phone, notes, created_by)::text from public.admin_org_backoffice((select id from made))),
  row('+503 7000 0000'::text, 'Viene referido'::text, 'admin:ops@bitacora.test'::text)::text,
  'the backoffice keeps the contact, the notes and who onboarded it');
select is(
  (select actor from public.audit_log where org_id = (select id from made) and entity = 'orgs' and action = 'insert'),
  'admin:ops@bitacora.test', 'the audit log names the admin');

select throws_ok(
  $$select public.admin_create_org('admin:x@y.z', 'X', 'a0000000-0000-4000-a000-000000000002', 'M', 'nope', 'America/El_Salvador', 'l')$$,
  '22023', null, 'an unknown plan is refused');
select throws_ok(
  $$select public.admin_create_org('admin:x@y.z', 'X', 'a0000000-0000-4000-a000-000000000002', 'M', 'pro', 'Mars/Olympus', 'l')$$,
  '22023', null, 'so is an unknown time zone');
select throws_ok(
  $$select public.admin_create_org('someone', 'X', 'a0000000-0000-4000-a000-000000000002', 'M', 'pro', 'America/El_Salvador', 'l')$$,
  '22023', null, 'and a call that doesn''t say which admin is making it');

-- ── Managing ──────────────────────────────────────────────────────────────────
select lives_ok(
  $$select public.admin_update_org('admin:ops@bitacora.test', 'b1000000-0000-4000-a000-000000000001', 'Otra Empresa S.A.', 'pro', 'America/El_Salvador', 'gal')$$,
  'an admin renames a company and moves it to another plan');
select is(
  (select row(name, plan_id, fuel_unit)::text from public.orgs where id = 'b1000000-0000-4000-a000-000000000001'),
  row('Otra Empresa S.A.'::text, 'pro'::text, 'gal'::text)::text, 'and it sticks');
select is(
  (select actor from public.audit_log
    where org_id = 'b1000000-0000-4000-a000-000000000001' and entity = 'orgs' and action = 'update' order by id desc limit 1),
  'admin:ops@bitacora.test', 'audited as the admin');
select throws_ok(
  $$select public.admin_update_org('admin:ops@bitacora.test', gen_random_uuid(), 'X', 'pro', 'America/El_Salvador', 'l')$$,
  'P0002', null, 'a company that doesn''t exist is an error, not a silent nothing');

-- Back to Básico (2 users): Ana is one, Miguel makes two, a third doesn't fit.
select public.admin_update_org('admin:ops@bitacora.test', 'b1000000-0000-4000-a000-000000000001', 'Otra Empresa', 'basico', 'America/El_Salvador', 'l');
select lives_ok(
  $$select public.admin_add_member('admin:ops@bitacora.test', 'b1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', 'staff', 'Miguel')$$,
  'an admin adds someone to a company');
select throws_ok(
  $$select public.admin_add_member('admin:ops@bitacora.test', 'b1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000001', 'staff', 'Carlos')$$,
  'P0001', null, 'but not past the plan''s user limit');
select throws_ok(
  $$select public.admin_remove_member('admin:ops@bitacora.test', 'b1000000-0000-4000-a000-000000000001', 'b0000000-0000-4000-a000-000000000001')$$,
  'P0001', null, 'and can''t remove the last owner');
select lives_ok(
  $$select public.admin_remove_member('admin:ops@bitacora.test', 'b1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002')$$,
  'anyone else can go');

select is(
  (select members from public.admin_org_stats() where org_id = 'a1000000-0000-4000-a000-000000000001'), 2::bigint,
  'the numbers count a company''s members');
select is(
  (select array_agg(email order by email) from public.admin_org_members('a1000000-0000-4000-a000-000000000001')),
  array['owner@demo.test', 'staff@demo.test'], 'and its people come with their emails');

-- Notes and the steps ticked by hand, for a company that had no backoffice row yet.
select public.admin_set_milestone('admin:ops@bitacora.test', 'a1000000-0000-4000-a000-000000000001', 'labels', true);
select public.admin_save_notes('admin:ops@bitacora.test', 'a1000000-0000-4000-a000-000000000001', ' 2222-0000 ', 'Paga puntual');
select is(
  (select row(contact_phone, notes, labels_delivered_at is not null, setup_fee_paid_at is not null)::text
    from public.admin_org_backoffice('a1000000-0000-4000-a000-000000000001')),
  row('2222-0000'::text, 'Paga puntual'::text, true, false)::text,
  'saving notes keeps the steps already ticked');
select public.admin_set_milestone('admin:ops@bitacora.test', 'a1000000-0000-4000-a000-000000000001', 'labels', false);
select ok(
  (select labels_delivered_at is null and notes = 'Paga puntual' from public.admin_org_backoffice('a1000000-0000-4000-a000-000000000001')),
  'and unticking a step keeps the notes');
select throws_ok(
  $$select public.admin_set_milestone('admin:ops@bitacora.test', 'a1000000-0000-4000-a000-000000000001', 'nope', true)$$,
  '22023', null, 'an unknown step is refused');

-- ── Suspending ────────────────────────────────────────────────────────────────
select public.admin_set_org_suspended('admin:ops@bitacora.test', 'b1000000-0000-4000-a000-000000000001', true);
create temp table first_suspension as select suspended_at from public.orgs where id = 'b1000000-0000-4000-a000-000000000001';
grant select on first_suspension to authenticated;
select ok((select suspended_at is not null from first_suspension), 'suspending stamps the company');
select public.admin_set_org_suspended('admin:ops@bitacora.test', 'b1000000-0000-4000-a000-000000000001', true);
select is(
  (select suspended_at from public.orgs where id = 'b1000000-0000-4000-a000-000000000001'),
  (select suspended_at from first_suspension), 'suspending again keeps the first date');

reset role;
set local role authenticated;
set local request.jwt.claims to '{"sub":"b0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select ok(
  (select suspended_at is not null from public.orgs where id = 'b1000000-0000-4000-a000-000000000001'),
  'its owner can see that it''s suspended');
reset role;

set local role service_role;
select public.admin_set_org_suspended('admin:ops@bitacora.test', 'b1000000-0000-4000-a000-000000000001', false);
select ok(
  (select suspended_at is null from public.orgs where id = 'b1000000-0000-4000-a000-000000000001'), 'and restoring clears it');
reset role;

select * from finish();
rollback;
