-- Phase 2 acceptance: a user from org A can't read or change any row of org B.
-- Tables are discovered from the catalog, so new org_id tables are covered automatically.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema tests;
grant usage on schema tests to authenticated, anon;

-- Public tables that carry org_id (listed as postgres, so RLS doesn't hide any).
create function tests.org_tables() returns setof text
language sql stable security definer set search_path = '' as $$
  select c.table_name::text
  from information_schema.columns c
  join information_schema.tables t using (table_schema, table_name)
  where c.table_schema = 'public' and c.column_name = 'org_id' and t.table_type = 'BASE TABLE'
  order by 1;
$$;

-- Row counts and mutations run as the caller, so RLS applies.
create function tests.count_rows(t text, org uuid) returns bigint
language plpgsql set search_path = '' as $$
declare n bigint;
begin
  execute format('select count(*) from public.%I where org_id = $1', t) into n using org;
  return n;
end $$;

create function tests.update_rows(t text, org uuid) returns bigint
language plpgsql set search_path = '' as $$
declare n bigint;
begin
  execute format('update public.%I set org_id = org_id where org_id = $1', t) using org;
  get diagnostics n = row_count;
  return n;
end $$;

create function tests.delete_rows(t text, org uuid) returns bigint
language plpgsql set search_path = '' as $$
declare n bigint;
begin
  execute format('delete from public.%I where org_id = $1', t) using org;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on all functions in schema tests to authenticated, anon;

-- ── Structure ─────────────────────────────────────────────────────────────────
select is(
  (select array_agg(c.relname::text order by c.relname)
   from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  null,
  'every public table has row level security enabled'
);

select cmp_ok((select count(*) from tests.org_tables()), '>=', 17::bigint, 'org_id tables discovered');

-- The test only means something if org B has data everywhere.
select cmp_ok(tests.count_rows(t, 'b1000000-0000-4000-a000-000000000001'), '>', 0::bigint,
              format('seed has org B rows in %s', t))
from tests.org_tables() t;

-- ── Reads as org A's owner ────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';

select is(tests.count_rows(t, 'b1000000-0000-4000-a000-000000000001'), 0::bigint,
          format('org A owner reads no org B rows in %s', t))
from tests.org_tables() t;

select cmp_ok(tests.count_rows(t, 'a1000000-0000-4000-a000-000000000001'), '>', 0::bigint,
              format('org A owner reads own rows in %s', t))
from tests.org_tables() t;

select is((select count(*) from public.orgs where id = 'b1000000-0000-4000-a000-000000000001'), 0::bigint,
          'org A owner cannot see org B in orgs');

-- ── Writes as org A's owner ───────────────────────────────────────────────────
select is(tests.update_rows(t, 'b1000000-0000-4000-a000-000000000001'), 0::bigint,
          format('org A owner updates no org B rows in %s', t))
from tests.org_tables() t;

select is(tests.delete_rows(t, 'b1000000-0000-4000-a000-000000000001'), 0::bigint,
          format('org A owner deletes no org B rows in %s', t))
from tests.org_tables() t;

select throws_ok(
  $$ insert into public.customers (org_id, name) values ('b1000000-0000-4000-a000-000000000001', 'Intruso') $$,
  '42501', null, 'org A owner cannot insert into org B'
);

select throws_ok(
  $$ update public.customers set org_id = 'b1000000-0000-4000-a000-000000000001'
     where org_id = 'a1000000-0000-4000-a000-000000000001' $$,
  '42501', null, 'org A owner cannot move a row into org B'
);

select throws_ok(
  $$ insert into public.contract_machines (org_id, contract_id, machine_id, on_rent_at)
     values ('a1000000-0000-4000-a000-000000000001', 'b7000000-0000-4000-a000-000000000001',
             'a5000000-0000-4000-a000-000000000002', now()) $$,
  '23503', null, 'org A cannot link its rows to an org B contract'
);

select throws_ok(
  $$ insert into public.org_members (org_id, user_id, role)
     values ('b1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000001', 'owner') $$,
  '42501', null, 'org A owner cannot join org B'
);

-- ── Org A staff ───────────────────────────────────────────────────────────────
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select is(tests.count_rows(t, 'b1000000-0000-4000-a000-000000000001'), 0::bigint,
          format('org A staff reads no org B rows in %s', t))
from tests.org_tables() t;

select lives_ok(
  $$ insert into public.downtime_events (org_id, machine_id, started_at, reason_code)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000002', now(), 'repair') $$,
  'staff can report downtime'
);

select throws_ok(
  $$ insert into public.billing_policies (org_id, name) values ('a1000000-0000-4000-a000-000000000001', 'Mía') $$,
  '42501', null, 'staff cannot create billing policies'
);

select throws_ok(
  $$ insert into public.payments (org_id, contract_id, amount_cents, method, paid_at)
     values ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 100, 'cash', now()) $$,
  '42501', null, 'staff cannot record payments'
);

select is(tests.delete_rows('machines', 'a1000000-0000-4000-a000-000000000001'), 0::bigint,
          'staff cannot delete machines');

select throws_ok(
  $$ update public.orgs set plan_id = 'flota' $$,
  '42501', null, 'members cannot change their plan'
);

-- ── Anonymous ─────────────────────────────────────────────────────────────────
reset role;
set local role anon;
set local request.jwt.claims to '{"role":"anon"}';

select throws_ok($$ select * from public.machines $$, '42501', null, 'anon cannot read machines');
select throws_ok($$ select * from public.orgs $$, '42501', null, 'anon cannot read orgs');

reset role;
select * from finish();
rollback;
