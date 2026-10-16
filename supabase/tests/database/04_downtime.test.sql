-- Phase 4: staff PINs, the QR reporter functions and the downtime rules behind dashboard edits.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed ids (supabase/seed.sql)
--   org A a1…01: owner a0…01 (PIN 1470), staff a0…02 (PIN 2580)
--   Retro 3 a5…01 on contract a7…01 since 2026-10-05; Retro 5 a5…02 available; Retro 1 a5…04 down (open event)

create temporary table ids (k text primary key, id uuid, t text);
grant all on ids to authenticated, service_role;
insert into ids (k, t) select 'retro3', qr_token from public.machines where id = 'a5000000-0000-4000-a000-000000000001';
insert into ids (k, t) select 'retro5', qr_token from public.machines where id = 'a5000000-0000-4000-a000-000000000002';
insert into ids (k, t) select 'otra', qr_token from public.machines where id = 'b5000000-0000-4000-a000-000000000001';
create function pg_temp.tok(k text) returns text language sql as $$ select t from ids where ids.k = tok.k $$;

-- ── PINs ──────────────────────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select throws_ok($$ select pin_hash from public.org_members $$, '42703', null, 'org_members has no PIN hash column');
select throws_ok($$ select * from private.member_pins $$, '42501', null, 'members cannot read PIN hashes');
select lives_ok(
  $$ select public.set_member_pin('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', '3691') $$,
  'staff can change their own PIN'
);
select isnt((select pin_set_at from public.org_members where user_id = 'a0000000-0000-4000-a000-000000000002'), null,
            'the member row records that a PIN is set');
select throws_ok(
  $$ select public.set_member_pin('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000001', '3692') $$,
  '42501', null, 'staff cannot set someone else''s PIN'
);
select throws_ok(
  $$ select public.set_member_pin('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', '12a4') $$,
  'P0001', 'a PIN is 4 to 6 digits', 'a PIN is digits only'
);
select throws_ok(
  $$ select public.set_member_pin('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', '4567') $$,
  'P0001', 'that PIN is too easy to guess', 'sequential PINs are rejected'
);
select throws_ok(
  $$ select public.set_member_pin('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', '1470') $$,
  'P0001', 'PIN already in use', 'two members of an org cannot share a PIN'
);
select throws_ok(
  $$ select public.qr_machine('x') $$, '42501', null, 'signed-in users cannot call the QR functions directly'
);

set local request.jwt.claims to '{"sub":"b0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select throws_ok(
  $$ select public.set_member_pin('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', '8264') $$,
  '42501', null, 'another org cannot set org A PINs'
);
select lives_ok(
  $$ select public.set_member_pin('b1000000-0000-4000-a000-000000000001', 'b0000000-0000-4000-a000-000000000001', '8264') $$,
  'PINs only need to be unique within an org'
);

-- ── QR reporter (as the server route: service role) ───────────────────────────
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';

select results_eq(
  $$ select public.qr_machine(pg_temp.tok('retro3')) ->> 'name', public.qr_machine(pg_temp.tok('retro3')) ->> 'customer' $$,
  $$ values ('Retro 3', 'Constructora El Roble') $$,
  'the QR page shows the machine and who has it'
);
select is(public.qr_machine('no-such-token'), null, 'an unknown token shows nothing');

select is(
  public.qr_report(pg_temp.tok('retro5'), '8264', '10.0.0.1',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'down', 'at', now(), 'reason', 'repair')) ->> 'error',
  'bad_pin', 'another org''s PIN does not work on org A machines'
);

-- An offline "down" report synced two hours late keeps the device time.
insert into ids (k, id) values ('r1', gen_random_uuid());
select results_eq(
  $$ select r ->> 'ok', r ->> 'result', (r ->> 'started_at')::timestamptz = now() - interval '2 hours'
     from public.qr_report(pg_temp.tok('retro3'), '3691', '10.0.0.1',
       jsonb_build_object('id', (select id from ids where k = 'r1'), 'kind', 'down',
                          'at', now() - interval '2 hours', 'reason', 'parts', 'notes', 'Sin bomba')) r $$,
  $$ values ('true', 'opened', true) $$,
  'a down report opens an event at the reported time'
);
select results_eq(
  $$ select e.source::text, e.reported_by, e.contract_id, e.received_at = now(), e.customer_status::text, e.notes
     from public.downtime_events e where e.machine_id = 'a5000000-0000-4000-a000-000000000001' and e.ended_at is null $$,
  $$ values ('qr', 'a0000000-0000-4000-a000-000000000002'::uuid, 'a7000000-0000-4000-a000-000000000001'::uuid, true, 'pending', 'Sin bomba') $$,
  'the event records the reporter, the contract, when it arrived and starts unconfirmed'
);
select is((select status::text from public.machines where id = 'a5000000-0000-4000-a000-000000000001'), 'down',
          'the machine is down');
select is(
  (select actor from public.audit_log where entity = 'downtime_events' and action = 'insert' order by id desc limit 1),
  'user:a0000000-0000-4000-a000-000000000002', 'the audit log names the PIN holder'
);

select is(
  public.qr_report(pg_temp.tok('retro3'), '3691', '10.0.0.1',
    jsonb_build_object('id', (select id from ids where k = 'r1'), 'kind', 'down', 'at', now(), 'reason', 'parts')) ->> 'duplicate',
  'true', 'resending the same report is answered, not applied twice'
);
select is((select count(*) from public.downtime_events where machine_id = 'a5000000-0000-4000-a000-000000000001' and ended_at is null),
          1::bigint, 'still one open event');
select is(
  public.qr_report(pg_temp.tok('retro3'), '1470', '10.0.0.1',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'down', 'at', now(), 'reason', 'repair')) ->> 'result',
  'already_open', 'a second down report finds the open event'
);
select is(
  public.qr_report(pg_temp.tok('retro3'), '1470', '10.0.0.1',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'up', 'at', now() - interval '3 hours')) ->> 'result',
  'stale', 'an up report from before the event started changes nothing'
);
select results_eq(
  $$ select r ->> 'result', (r ->> 'ended_at')::timestamptz = now(), r ->> 'adjusted'
     from public.qr_report(pg_temp.tok('retro3'), '1470', '10.0.0.1',
       jsonb_build_object('id', gen_random_uuid(), 'kind', 'up', 'at', now() + interval '1 hour')) r $$,
  $$ values ('closed', true, 'true') $$,
  'an up report closes the event; a device clock ahead of the server is pulled back to now'
);
select results_eq(
  $$ select ended_by, ended_received_at = now() from public.downtime_events
     where machine_id = 'a5000000-0000-4000-a000-000000000001' and started_at = now() - interval '2 hours' $$,
  $$ values ('a0000000-0000-4000-a000-000000000001'::uuid, true) $$,
  'the close records who reported it and when it arrived'
);
select is((select status::text from public.machines where id = 'a5000000-0000-4000-a000-000000000001'), 'rented',
          'the machine is back on rent');
select is(
  public.qr_report(pg_temp.tok('retro3'), '1470', '10.0.0.1',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'down', 'at', now() - interval '1 hour', 'reason', 'repair')) ->> 'result',
  'stale', 'a queued down report older than the last recorded event changes nothing'
);
select is(
  public.qr_report(pg_temp.tok('retro3'), '1470', '10.0.0.1',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'up', 'at', now())) ->> 'result',
  'not_open', 'an up report with nothing open changes nothing'
);
select is(
  public.qr_report(pg_temp.tok('retro5'), '1470', '10.0.0.1',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'down', 'at', now() - interval '8 days', 'reason', 'repair')) ->> 'error',
  'too_old', 'reports older than a week are refused'
);
select is(
  public.qr_report(pg_temp.tok('retro5'), '1470', '10.0.0.1',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'down', 'at', now(), 'reason', 'aliens')) ->> 'error',
  'invalid', 'unknown reason codes are refused'
);

-- Photo for an accepted report.
select lives_ok(
  $$ select public.qr_attach_photo((select id from ids where k = 'r1'), 'a1000000-0000-4000-a000-000000000001/x/y.jpg') $$,
  'the route can attach the uploaded photo'
);
select is((select photo_path from public.downtime_events where started_at = now() - interval '2 hours'),
          'a1000000-0000-4000-a000-000000000001/x/y.jpg', 'the photo is on the event');

-- Rate limiting: five wrong PINs lock the token for 15 minutes, even for the right PIN.
select public.qr_report(pg_temp.tok('retro5'), '0000', '10.0.0.2', jsonb_build_object('id', gen_random_uuid(), 'kind', 'up', 'at', now()))
from generate_series(1, 5);
select is(
  public.qr_report(pg_temp.tok('retro5'), '1470', '10.0.0.3',
    jsonb_build_object('id', gen_random_uuid(), 'kind', 'down', 'at', now(), 'reason', 'repair')) ->> 'error',
  'rate_limited', 'a token with five failed PINs is locked'
);
select is(
  public.qr_report(pg_temp.tok('otra'), '9999', '10.0.0.2', jsonb_build_object('id', gen_random_uuid(), 'kind', 'up', 'at', now())) ->> 'error',
  'bad_pin', 'other tokens still answer'
);
select public.qr_report('guess-' || i, '0000', '10.0.0.9', '{}') from generate_series(1, 20) i;
select is(
  public.qr_report(pg_temp.tok('otra'), '3691', '10.0.0.9', jsonb_build_object('id', gen_random_uuid(), 'kind', 'up', 'at', now())) ->> 'error',
  'rate_limited', 'an IP with twenty failures is locked'
);

-- ── Dashboard rules ───────────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';

select throws_ok(
  $$ insert into public.downtime_events (org_id, machine_id, started_at, ended_at, reason_code)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
             now() - interval '3 hours', now() - interval '30 minutes', 'repair') $$,
  '23P01', null, 'events on one machine cannot overlap'
);
select throws_ok(
  $$ update public.downtime_events set customer_status = 'confirmed' where started_at = now() - interval '2 hours' $$,
  '42501', null, 'staff cannot confirm downtime for the customer'
);
select lives_ok(
  $$ insert into public.downtime_events (org_id, machine_id, started_at, ended_at, reason_code)
     values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
             '2031-01-10 08:00-06', '2031-01-10 12:00-06', 'repair') $$,
  'staff can log a past event from the dashboard'
);
select results_eq(
  $$ select contract_id, reported_by, ended_by from public.downtime_events where started_at = '2031-01-10 08:00-06' $$,
  $$ values ('a7000000-0000-4000-a000-000000000001'::uuid, 'a0000000-0000-4000-a000-000000000002'::uuid,
             'a0000000-0000-4000-a000-000000000002'::uuid) $$,
  'a dashboard event gets the contract and the person who logged it'
);

set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
select lives_ok(
  $$ update public.downtime_events set customer_status = 'confirmed' where started_at = '2031-01-10 08:00-06' $$,
  'the owner can confirm for the customer'
);
update public.downtime_events set notes = 'Manguera' where started_at = '2031-01-10 08:00-06';
select is((select customer_status::text from public.downtime_events where started_at = '2031-01-10 08:00-06'), 'confirmed',
          'editing notes keeps the confirmation');
update public.downtime_events set ended_at = '2031-01-10 15:00-06' where started_at = '2031-01-10 08:00-06';
select is((select customer_status::text from public.downtime_events where started_at = '2031-01-10 08:00-06'), 'pending',
          'changing the times of a confirmed event asks for confirmation again');

select isnt(public.regenerate_qr_token('a5000000-0000-4000-a000-000000000002'), pg_temp.tok('retro5'),
            'the owner can issue a new QR code');
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
select throws_ok($$ select public.regenerate_qr_token('a5000000-0000-4000-a000-000000000002') $$, '42501', null,
                 'staff cannot issue new QR codes');

reset role;
select * from finish();
rollback;
