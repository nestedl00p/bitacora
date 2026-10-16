-- Immutability, plan limits, audit logging and org creation.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ── Immutability ──────────────────────────────────────────────────────────────
select throws_ok(
  $$ update public.billing_policy_versions set config = config || '{"cascade":false}'
     where id = 'a3000000-0000-4000-a000-000000000001' $$,
  'P0001', null, 'policy versions cannot be edited'
);

select throws_ok(
  $$ delete from public.billing_policy_versions where id = 'a3000000-0000-4000-a000-000000000001' $$,
  'P0001', null, 'policy versions cannot be deleted'
);

select throws_ok(
  $$ update public.billing_runs set total_cents = 1 where id = 'a8000000-0000-4000-a000-000000000001' $$,
  'P0001', null, 'issued runs cannot be edited'
);

select throws_ok(
  $$ update public.billing_runs set status = 'void', voided_at = now()
     where id = 'a8000000-0000-4000-a000-000000000001' $$,
  'P0001', null, 'voiding needs a reason'
);

select lives_ok(
  $$ update public.billing_runs set status = 'void', voided_at = now(), void_reason = 'Periodo mal calculado'
     where id = 'a8000000-0000-4000-a000-000000000001' $$,
  'issued runs can be voided with a reason'
);

select throws_ok(
  $$ update public.billing_runs set void_reason = 'otro' where id = 'a8000000-0000-4000-a000-000000000001' $$,
  'P0001', null, 'void runs are immutable'
);

select throws_ok(
  $$ update public.contracts set policy_snapshot = '{"schemaVersion":1}'
     where id = 'a7000000-0000-4000-a000-000000000001' $$,
  'P0001', null, 'a signed contract keeps its policy snapshot'
);

select throws_ok(
  $$ insert into public.downtime_events (org_id, machine_id, started_at, reason_code)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000004', now(), 'repair') $$,
  '23505', null, 'a machine cannot have two open downtime events'
);

select throws_ok(
  $$ delete from public.org_members
     where org_id = 'b1000000-0000-4000-a000-000000000001' and user_id = 'b0000000-0000-4000-a000-000000000001' $$,
  'P0001', null, 'the last owner cannot be removed'
);

-- ── Plan limits (Otra Empresa is on Básico: 10 machines, 2 users) ─────────────
select lives_ok(
  $$ insert into public.machines (org_id, name)
     select 'b1000000-0000-4000-a000-000000000001', 'Extra ' || i from generate_series(1, 9) i $$,
  'Básico allows 10 active machines'
);

select throws_ok(
  $$ insert into public.machines (org_id, name) values ('b1000000-0000-4000-a000-000000000001', 'Una más') $$,
  'P0001', null, 'the 11th machine is refused'
);

select lives_ok(
  $$ insert into public.machines (org_id, name, status) values ('b1000000-0000-4000-a000-000000000001', 'Retirada', 'retired') $$,
  'retired machines do not count'
);

select throws_ok(
  $$ update public.machines set status = 'available' where name = 'Retirada' $$,
  'P0001', null, 'un-retiring past the limit is refused'
);

insert into auth.users (id, email, aud, role) values
  ('c0000000-0000-4000-a000-000000000001', 'x1@otra.test', 'authenticated', 'authenticated'),
  ('c0000000-0000-4000-a000-000000000002', 'x2@otra.test', 'authenticated', 'authenticated');

select lives_ok(
  $$ insert into public.org_members (org_id, user_id) values ('b1000000-0000-4000-a000-000000000001', 'c0000000-0000-4000-a000-000000000001') $$,
  'Básico allows a second user'
);

select throws_ok(
  $$ insert into public.org_members (org_id, user_id) values ('b1000000-0000-4000-a000-000000000001', 'c0000000-0000-4000-a000-000000000002') $$,
  'P0001', null, 'the third user is refused'
);

-- ── Audit log ─────────────────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';

insert into public.customers (id, org_id, name)
values ('a6000000-0000-4000-a000-0000000000ff', 'a1000000-0000-4000-a000-000000000001', 'Cliente nuevo');
update public.customers set name = 'Cliente renombrado' where id = 'a6000000-0000-4000-a000-0000000000ff';

select results_eq(
  $$ select actor, action, diff -> 'name' from public.audit_log
     where entity = 'customers' and entity_id = 'a6000000-0000-4000-a000-0000000000ff' order by id $$,
  $$ values ('user:a0000000-0000-4000-a000-000000000001', 'insert', '"Cliente nuevo"'::jsonb),
            ('user:a0000000-0000-4000-a000-000000000001', 'update', '["Cliente nuevo", "Cliente renombrado"]'::jsonb) $$,
  'changes are audited with the acting user and a diff'
);

select throws_ok(
  $$ insert into public.audit_log (org_id, actor, action, entity) values ('a1000000-0000-4000-a000-000000000001', 'me', 'x', 'y') $$,
  '42501', null, 'users cannot write the audit log directly'
);

-- ── Org creation ──────────────────────────────────────────────────────────────
set local request.jwt.claims to '{"sub":"c0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select isnt(
  public.create_org('Mi Alquiladora', 'Luis', $$[
    {"name": "Por día", "preset_id": "por_dia", "config": {"schemaVersion": 1, "name": "Por día", "rates": {"day": 15000}}},
    {"name": "Mejor tarifa", "preset_id": "mejor_tarifa", "is_default": true,
     "config": {"schemaVersion": 1, "name": "Mejor tarifa", "rates": {"day": 15000, "week": 75000}}}
  ]$$::jsonb),
  null, 'a signed-in user can create an org'
);
select results_eq(
  $$ select o.name, m.role::text, (select count(*) from public.holidays h where h.org_id = o.id)
     from public.orgs o join public.org_members m on m.org_id = o.id $$,
  $$ values ('Mi Alquiladora', 'owner', 22::bigint) $$,
  'the creator becomes owner, sees only the new org, and holidays are seeded'
);
select results_eq(
  $$ select p.name, v.version, p.id = o.default_policy_id
     from public.billing_policies p
     join public.billing_policy_versions v on v.id = p.current_version_id
     join public.orgs o on o.id = p.org_id
     order by p.name $$,
  $$ values ('Mejor tarifa', 1, true), ('Por día', 1, false) $$,
  'starting policies are created with a first version and the default set'
);
select throws_ok(
  $$ select public.create_org('Rota', null, '[{"name": "Mala", "config": {"schemaVersion": 2}}]') $$,
  '23514', null, 'an invalid policy config rolls the whole org back'
);
select is((select count(*) from public.orgs where name = 'Rota'), 0::bigint, 'no half-created org is left behind');

reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';
select throws_ok($$ select public.create_org('Nadie') $$, '42501', null, 'anon cannot create orgs');

reset role;
select * from finish();
rollback;
