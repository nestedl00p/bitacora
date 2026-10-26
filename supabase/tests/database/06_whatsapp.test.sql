-- Phase 6: downtime prompts queued by trigger, customer replies through the webhook function,
-- the sender's lease, delivery statuses, auto-confirm and owner WhatsApp numbers.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Seed ids (supabase/seed.sql)
--   org A a1…01 sends WhatsApp; owner a0…01 (+50370009999), staff a0…02
--   Excavadora 3 a5…01 on contract a7…01 for Constructora El Roble (+50370000001); Excavadora 4 a5…02 not on rent
--   org B b1…01 does not send WhatsApp; Excavadora A b5…01 on contract b7…01

create temporary table ids (k text primary key, id uuid);
grant all on ids to authenticated, service_role;
create function pg_temp.id(k text) returns uuid language sql as $$ select id from ids where ids.k = id.k $$;
create function pg_temp.prompt(p_event uuid, p_template text) returns uuid language sql as $$
  select id from public.notifications where related_id = p_event and template = p_template order by created_at desc limit 1
$$;

-- ── Prompts are queued when downtime opens, closes or changes ─────────────────
with x as (
  insert into public.downtime_events (org_id, machine_id, started_at, reason_code, source)
  values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', now() - interval '3 hours', 'repair', 'qr')
  returning id
) insert into ids select 'ev1', id from x;

select results_eq(
  $$ select template, "to", status::text, payload ->> 'machine', payload ->> 'customer', (payload ->> 'started_at')::timestamptz = now() - interval '3 hours'
     from public.notifications where related_id = pg_temp.id('ev1') $$,
  $$ values ('downtime_opened', '+50370000001', 'queued', 'Excavadora 3', 'Constructora El Roble', true) $$,
  'opening downtime on a rented machine queues a prompt to the customer, with the facts asked about'
);

update public.downtime_events set ended_at = now() - interval '2 hours' where id = pg_temp.id('ev1');
select results_eq(
  $$ select template, status::text from public.notifications where related_id = pg_temp.id('ev1') order by created_at, template $$,
  $$ values ('downtime_closed', 'queued'), ('downtime_opened', 'cancelled') $$,
  'closing it queues the close prompt and cancels the unsent open prompt'
);

update public.downtime_events set notes = 'Manguera rota' where id = pg_temp.id('ev1');
select is((select count(*)::int from public.notifications where related_id = pg_temp.id('ev1')), 2, 'a note alone asks nothing');

update public.notifications set status = 'sent', sent_at = now(), provider_message_id = 'wamid.closed1'
  where id = pg_temp.prompt(pg_temp.id('ev1'), 'downtime_closed');

with x as (
  insert into public.downtime_events (org_id, machine_id, started_at, reason_code)
  values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000002', now() - interval '1 hour', 'repair')
  returning id
) insert into ids select 'yard', id from x;
select is((select count(*)::int from public.notifications where related_id = pg_temp.id('yard')), 0,
  'a machine in the yard has no customer to ask');

with x as (
  insert into public.downtime_events (org_id, machine_id, started_at, reason_code)
  values ('b1000000-0000-4000-a000-000000000001', 'b5000000-0000-4000-a000-000000000001', now() - interval '1 hour', 'repair')
  returning id
) insert into ids select 'orgb', id from x;
select is((select count(*)::int from public.notifications where related_id = pg_temp.id('orgb')), 0,
  'an org without WhatsApp queues nothing');

-- ── Replies (as the webhook route: service role) ──────────────────────────────
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';

select is(
  public.whatsapp_reply('wamid.in1', '+50379999999', 'dt:' || pg_temp.prompt(pg_temp.id('ev1'), 'downtime_closed') || ':c', null) ->> 'result',
  'unknown', 'a button pressed from another number does nothing'
);
select is(
  public.whatsapp_reply('wamid.in2', '+50370000001', 'dt:' || pg_temp.prompt(pg_temp.id('ev1'), 'downtime_closed') || ':c', null) ->> 'result',
  'confirmed', 'Confirmar confirms the event'
);
select is(
  public.whatsapp_reply('wamid.in2', '+50370000001', 'dt:' || pg_temp.prompt(pg_temp.id('ev1'), 'downtime_closed') || ':d', null) ->> 'result',
  'duplicate', 'a webhook retry of the same message is not applied again'
);
reset role;

select results_eq(
  $$ select customer_status::text, customer_replied_at is not null from public.downtime_events where id = pg_temp.id('ev1') $$,
  $$ values ('confirmed', true) $$, 'the event records the answer and when it came'
);
select is(
  (select actor from public.audit_log where entity = 'downtime_events' and entity_id = pg_temp.id('ev1')::text
     and diff ? 'customer_status' order by id desc limit 1),
  'whatsapp:+50370000001', 'the audit log says the customer answered over WhatsApp'
);
select results_eq(
  $$ select template, "to" from public.notifications where related_id = pg_temp.id('ev1') and template like 'reply_%' $$,
  $$ values ('reply_confirmed', '+50370000001') $$, 'the customer gets a thank-you'
);

-- The owner corrects the start: the answer no longer holds and the customer is asked again.
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
update public.downtime_events set started_at = now() - interval '4 hours' where id = pg_temp.id('ev1');
reset role;
select results_eq(
  $$ select customer_status::text, customer_replied_at is null from public.downtime_events where id = pg_temp.id('ev1') $$,
  $$ values ('pending', true) $$, 'a correction makes the event pending again'
);
select is((select status::text from public.notifications where id = pg_temp.prompt(pg_temp.id('ev1'), 'downtime_corrected')), 'queued',
  'and queues a correction prompt');

set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
select is(
  public.whatsapp_reply('wamid.in3', '+50370000001', 'dt:' || pg_temp.prompt(pg_temp.id('ev1'), 'downtime_closed') || ':c', null) ->> 'result',
  'outdated', 'an answer to the old prompt cannot confirm the corrected facts'
);
select is(
  public.whatsapp_reply('wamid.in4', '+50370000001', 'dt:' || pg_temp.prompt(pg_temp.id('ev1'), 'downtime_corrected') || ':d', null) ->> 'result',
  'disputed', 'No estoy de acuerdo disputes the event'
);
select is(public.whatsapp_reply('wamid.in5', '+50370000001', null, 'La máquina paró a las 11, no a las 8') ->> 'result', 'note',
  'text after a dispute becomes the customer''s note');
select is(public.whatsapp_reply('wamid.in6', '+50370000001', null, 'Pregunten al operador') ->> 'result', 'note', 'later text is added to it');
select is(public.whatsapp_reply('wamid.in7', '+50370000002', null, 'Hola') ->> 'result', 'ignored', 'text from anyone else is only stored');
reset role;

select results_eq(
  $$ select customer_status::text, customer_note from public.downtime_events where id = pg_temp.id('ev1') $$,
  $$ values ('disputed', E'La máquina paró a las 11, no a las 8\nPregunten al operador') $$, 'the dispute and both messages are kept'
);
select results_eq(
  $$ select template, "to", payload ->> 'kind' from public.notifications
     where related_id = pg_temp.id('ev1') and template in ('owner_alert', 'reply_disputed', 'reply_note', 'reply_outdated') order by template $$,
  $$ values ('owner_alert', '+50370009999', 'dispute'), ('reply_disputed', '+50370000001', null),
            ('reply_note', '+50370000001', null), ('reply_outdated', '+50370000001', null) $$,
  'the owner is alerted at once; the customer gets one thank-you for the note'
);

-- Signed-in members can't write the customer's side.
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000001","role":"authenticated"}';
update public.downtime_events set customer_note = 'Todo bien', customer_replied_at = null where id = pg_temp.id('ev1');
select results_eq(
  $$ select customer_note, customer_replied_at is not null from public.downtime_events where id = pg_temp.id('ev1') $$,
  $$ values (E'La máquina paró a las 11, no a las 8\nPregunten al operador', true) $$,
  'not even the owner can edit what the customer said'
);
select throws_ok($$ select * from private.whatsapp_inbound $$, '42501', null, 'members cannot read the raw inbound log');
select throws_ok($$ select public.whatsapp_reply('x', '+50370000001', null, 'x') $$, '42501', null, 'members cannot call the webhook function');
select throws_ok($$ select * from public.claim_notifications(10) $$, '42501', null, 'members cannot claim the outbox');
select throws_ok($$ select public.auto_confirm_downtime(gen_random_uuid()) $$, '42501', null, 'members cannot auto-confirm');
reset role;

-- ── Auto-confirm ──────────────────────────────────────────────────────────────
with x as (
  insert into public.downtime_events (org_id, machine_id, started_at, ended_at, reason_code)
  values ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
          now() - interval '90 minutes', now() - interval '30 minutes', 'parts')
  returning id
) insert into ids select 'ev2', id from x;
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
select ok(public.auto_confirm_downtime(pg_temp.prompt(pg_temp.id('ev2'), 'downtime_closed')), 'silence can confirm when the policy says so');
select ok(not public.auto_confirm_downtime(pg_temp.prompt(pg_temp.id('ev2'), 'downtime_closed')), 'but only a pending event');
select ok(not public.auto_confirm_downtime(pg_temp.prompt(pg_temp.id('ev1'), 'downtime_corrected')), 'and never a disputed one');
reset role;
select is((select customer_status::text from public.downtime_events where id = pg_temp.id('ev2')), 'confirmed', 'the event is confirmed');

-- ── Sender lease and delivery statuses ────────────────────────────────────────
set local role service_role;
set local request.jwt.claims to '{"role":"service_role"}';
create temporary table claimed on commit drop as select id, attempts from public.claim_notifications(1000);
select ok((select count(*) from claimed) > 0, 'the sender claims what is due');
select is((select count(*)::int from public.claim_notifications(1000)), 0, 'a claimed message is not handed out twice');
reset role;
update public.notifications set send_after = now() - interval '1 second' where id = (select id from claimed limit 1);
set local role service_role;
select is((select attempts from public.claim_notifications(1000)), 2, 'a lease that ran out is claimed again, counting the attempt');

select public.whatsapp_status('wamid.closed1', 'delivered', now() - interval '1 minute');
select public.whatsapp_status('wamid.closed1', 'read', now());
reset role;
select results_eq(
  $$ select delivered_at = now() - interval '1 minute', read_at = now(), status::text from public.notifications where provider_message_id = 'wamid.closed1' $$,
  $$ values (true, true, 'sent') $$, 'delivered and read times are kept'
);
set local role service_role;
select public.whatsapp_status('wamid.closed1', 'failed', now(), '131026: undeliverable');
reset role;
select results_eq(
  $$ select status::text, last_error from public.notifications where provider_message_id = 'wamid.closed1' $$,
  $$ values ('failed', '131026: undeliverable') $$, 'a failed delivery is recorded'
);

-- Deleting an event withdraws its unsent prompts.
update public.notifications set status = 'queued' where related_id = pg_temp.id('ev2');
delete from public.downtime_events where id = pg_temp.id('ev2');
select is((select count(*)::int from public.notifications where related_id = pg_temp.id('ev2') and status = 'queued'), 0,
  'deleting downtime cancels its queued prompts');

-- ── Owner numbers ─────────────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims to '{"sub":"a0000000-0000-4000-a000-000000000002","role":"authenticated"}';
select lives_ok(
  $$ select public.set_member_phone('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', '+50371112222') $$,
  'members set their own WhatsApp number'
);
select throws_ok(
  $$ select public.set_member_phone('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000001', '+50371113333') $$,
  '42501', null, 'staff cannot change the owner''s number'
);
select throws_ok(
  $$ select public.set_member_phone('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', '7111-2222') $$,
  '23514', null, 'numbers are stored in E.164'
);
update public.orgs set whatsapp_enabled = false where id = 'a1000000-0000-4000-a000-000000000001';
reset role;
select ok((select whatsapp_enabled from public.orgs where id = 'a1000000-0000-4000-a000-000000000001'), 'staff cannot turn WhatsApp off');

select * from finish();
rollback;
