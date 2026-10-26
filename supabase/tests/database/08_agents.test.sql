-- Phase 8: agent budgets and caps, drafts applied only by owners, WhatsApp routing and the job
-- queue. The model calls themselves are tested in packages/agents.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed ids (supabase/seed.sql)
--   org A a1…01 on Flota with every agent on; owner a0…01 (+50370009999), staff a0…02 (+50370008888)
--   Excavadora 3 a5…01 rented to El Roble (+50370000001); Excavadora 4 a5…02 in the yard; Excavadora 1 a5…04 down
--   org B b1…01 on Básico (no agents); Urbanizadora Sur (+50370000099)
--   pending downtime draft for Excavadora 4 sent by Miguel

create temporary table ids (k text primary key, id uuid);
grant all on ids to authenticated, service_role;
create function pg_temp.id(k text) returns uuid language sql as $$ select id from ids where ids.k = id.k $$;
create function pg_temp.draft(p_kind text, p_payload jsonb, p_org uuid default 'a1000000-0000-4000-a000-000000000001') returns uuid
language sql as $$
  insert into public.agent_drafts (org_id, agent, kind, summary, payload, source, reported_by)
  values (p_org, 'field_reporter', p_kind, 'prueba', p_payload, '+50370008888', 'a0000000-0000-4000-a000-000000000002')
  returning id
$$;

-- ── Budgets ───────────────────────────────────────────────────────────────────
select is(public.agent_budget('a1000000-0000-4000-a000-000000000001', 'field_reporter') -> 'allowed', 'true'::jsonb,
  'an agent in the plan and turned on may run');
select is(public.agent_budget('b1000000-0000-4000-a000-000000000001', 'field_reporter') ->> 'reason', 'not_in_plan',
  'Básico has no agents');

update public.orgs set agents_enabled = array_remove(agents_enabled, 'collections') where id = 'a1000000-0000-4000-a000-000000000001';
select is(public.agent_budget('a1000000-0000-4000-a000-000000000001', 'collections') ->> 'reason', 'disabled',
  'an agent the owner turned off does not run');

select throws_ok(
  $$ update public.orgs set agents_enabled = '{made_up}' where id = 'a1000000-0000-4000-a000-000000000001' $$,
  '23514', null, 'only known agents can be turned on');

select is((public.agent_budget('a1000000-0000-4000-a000-000000000001', 'owner_copilot') ->> 'used')::bigint, 3280::bigint,
  'usage this month counts the seeded call');

insert into public.agent_usage (org_id, agent, model, counted_tokens, cost_microusd, at)
values ('a1000000-0000-4000-a000-000000000001', 'owner_copilot', 'claude-haiku-5-5', 2000000, 1, now() - interval '40 days');
select is(public.agent_budget('a1000000-0000-4000-a000-000000000001', 'owner_copilot') -> 'allowed', 'true'::jsonb,
  'last month does not count toward this month''s cap');

insert into public.agent_usage (org_id, agent, model, counted_tokens, cost_microusd, at)
values ('a1000000-0000-4000-a000-000000000001', 'photo_check', 'claude-haiku-5-5', 20000000, 1, now());
select is(public.agent_budget('a1000000-0000-4000-a000-000000000001', 'owner_copilot') -> 'allowed', 'true'::jsonb,
  'the photo check is metered but not capped');

insert into public.agent_usage (org_id, agent, model, counted_tokens, cost_microusd, at)
values ('a1000000-0000-4000-a000-000000000001', 'owner_copilot', 'claude-haiku-5-5', 10000000, 1, now());
select is(public.agent_budget('a1000000-0000-4000-a000-000000000001', 'field_reporter') ->> 'reason', 'cap_reached',
  'once the month''s tokens reach the plan cap, every agent stops');

select results_eq(
  $$ select agent, calls from public.agent_usage_monthly
     where org_id = 'a1000000-0000-4000-a000-000000000001'
       and month = (date_trunc('month', now() at time zone 'America/El_Salvador'))::date
     order by agent $$,
  $$ values ('field_reporter', 1), ('owner_copilot', 1), ('photo_check', 1) $$,
  'monthly usage groups by the org''s calendar month and agent');

-- ── Reading as members ────────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select is((select count(*)::int from public.agent_drafts), 1, 'staff see the org''s drafts');
select is((select count(*)::int from public.agent_sessions), 0, 'staff do not see transcripts');
select is((select count(*)::int from public.agent_usage), 0, 'staff do not see usage');
select throws_ok($$ select public.agent_budget('b1000000-0000-4000-a000-000000000001', 'field_reporter') $$,
  '42501', null, 'no budget lookups for another org');

select throws_ok(
  $$ select public.apply_agent_draft((select id from public.agent_drafts limit 1)) $$,
  '42501', null, 'staff cannot apply a draft');
update public.agent_drafts set status = 'dismissed', reviewed_at = now();
select is((select count(*)::int from public.agent_drafts where status = 'dismissed'), 0, 'drafts cannot be written directly');

-- ── Owner applies field reports ───────────────────────────────────────────────
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';

insert into ids select 'seeded', id from public.agent_drafts where kind = 'downtime' and status = 'pending';
insert into ids select 'ev', public.apply_agent_draft(pg_temp.id('seeded'), '{"notes":"No arranca, batería"}');

select results_eq(
  $$ select machine_id, reason_code, source::text, reported_by, notes, ended_at is null
     from public.downtime_events where id = pg_temp.id('ev') $$,
  $$ values ('a5000000-0000-4000-a000-000000000002'::uuid, 'repair', 'whatsapp',
             'a0000000-0000-4000-a000-000000000002'::uuid, 'No arranca, batería', true) $$,
  'applying a downtime draft opens the event as reported over WhatsApp by the sender, with the owner''s edits');
select results_eq(
  $$ select status, result_id, reviewed_by from public.agent_drafts where id = pg_temp.id('seeded') $$,
  $$ values ('applied', pg_temp.id('ev'), 'a0000000-0000-4000-a000-000000000001'::uuid) $$,
  'the draft records what it created and who applied it');
select throws_ok($$ select public.apply_agent_draft(pg_temp.id('seeded')) $$, 'P0001', null, 'a draft applies once');

reset role;
insert into ids select 'up', pg_temp.draft('downtime', jsonb_build_object(
  'action', 'up', 'machine_id', 'a5000000-0000-4000-a000-000000000002', 'ended_at', now()));
insert into ids select 'up_none', pg_temp.draft('downtime', jsonb_build_object(
  'action', 'up', 'machine_id', 'a5000000-0000-4000-a000-000000000001', 'ended_at', now()));
insert into ids select 'reading', pg_temp.draft('reading', jsonb_build_object(
  'machine_id', 'a5000000-0000-4000-a000-000000000001', 'kind', 'shift_start', 'hour_meter', 4270.04,
  'read_at', now() - interval '1 hour', 'photo_path', 'a1/x/wa.jpg',
  'photo_check', jsonb_build_object('hourMeter', 4275, 'confidence', 'high', 'verification', 'mismatch', 'typed', 4270)));
insert into ids select 'foreign', pg_temp.draft('downtime', jsonb_build_object(
  'action', 'down', 'machine_id', 'b5000000-0000-4000-a000-000000000001', 'started_at', now(), 'reason_code', 'repair'));
insert into ids select 'policy', pg_temp.draft('policy', '{"config":{}}');
insert into ids select 'orgb', pg_temp.draft('handoff', '{}', 'b1000000-0000-4000-a000-000000000001');

set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';

select is(public.apply_agent_draft(pg_temp.id('up')), pg_temp.id('ev'), 'an "up" draft closes the open event');
select isnt((select ended_at from public.downtime_events where id = pg_temp.id('ev')), null, 'the event is closed');
select throws_ok($$ select public.apply_agent_draft(pg_temp.id('up_none')) $$, 'P0001', null,
  'an "up" with nothing open is refused');

insert into ids select 'rd', public.apply_agent_draft(pg_temp.id('reading'));
select results_eq(
  $$ select hour_meter, source::text, photo_path, photo_check ->> 'verification', 'photo_mismatch' = any(flags)
     from public.usage_readings where id = pg_temp.id('rd') $$,
  $$ values (4270.0::numeric(10,1), 'whatsapp', 'a1/x/wa.jpg', 'mismatch', true) $$,
  'a reading draft keeps the photo and the check run on it, and flags the mismatch');

select throws_ok($$ select public.apply_agent_draft(pg_temp.id('foreign')) $$, 'P0002', null,
  'a draft cannot point at another org''s machine');
select throws_ok($$ select public.apply_agent_draft(pg_temp.id('policy')) $$, 'P0001', null,
  'policies are applied in the editor, not here');
select lives_ok($$ select public.resolve_agent_draft(pg_temp.id('policy'), 'applied', null) $$,
  'the editor marks a policy draft applied');
select throws_ok($$ select public.resolve_agent_draft(pg_temp.id('up_none'), 'applied', null) $$, 'P0001', null,
  'a field report is never marked applied without being applied');
select lives_ok($$ select public.resolve_agent_draft(pg_temp.id('up_none'), 'dismissed', null) $$, 'it can be dismissed');
select throws_ok($$ select public.resolve_agent_draft(pg_temp.id('orgb'), 'dismissed', null) $$, '42501', null,
  'no resolving another org''s drafts');

-- A member's own update cannot smuggle a photo check in.
update public.usage_readings set photo_check = '{"verification":"match"}' where id = pg_temp.id('rd');
select is((select photo_check ->> 'verification' from public.usage_readings where id = pg_temp.id('rd')), 'mismatch',
  'signed-in writes still cannot touch the photo check');

reset role;
select is(
  (select count(*)::int from public.audit_log where entity = 'agent_drafts' and entity_id = pg_temp.id('up')::text and action = 'update'),
  1, 'resolving a draft is in the audit log');

-- ── WhatsApp routing ──────────────────────────────────────────────────────────
select is(public.whatsapp_route('+50370008888') ->> 'kind', 'member', 'a member''s number is a field report');
select is(public.whatsapp_route('+50370008888') ->> 'user_id', 'a0000000-0000-4000-a000-000000000002', 'from that member');
select is(public.whatsapp_route('+50370000001') ->> 'customer_id', 'a6000000-0000-4000-a000-000000000001', 'a customer''s number is a question');
select is(public.whatsapp_route('+50370000099'), null, 'an org that does not send WhatsApp routes nothing');
select is(public.whatsapp_route('+50379999999'), null, 'an unknown number routes nothing');

-- ── Jobs ──────────────────────────────────────────────────────────────────────
insert into public.agent_jobs (org_id, agent, input, dedupe_key)
values ('a1000000-0000-4000-a000-000000000001', 'field_reporter', '{"text":"hola"}', 'wamid.t1');
select throws_ok(
  $$ insert into public.agent_jobs (org_id, agent, input, dedupe_key)
     values ('a1000000-0000-4000-a000-000000000001', 'field_reporter', '{"text":"hola"}', 'wamid.t1') $$,
  '23505', null, 'a webhook retry does not queue the message twice');
select is((select count(*)::int from public.claim_agent_jobs(10)), 1, 'claiming takes the due job');
select is((select count(*)::int from public.claim_agent_jobs(10)), 0, 'a leased job is not claimed again until the lease ends');

select * from finish();
rollback;
