-- Phase 6: WhatsApp confirmations, reminders and the owner digest.
-- Nothing is sent from a request. Everything goes into public.notifications (the outbox) and a
-- background job sends it (apps/web/src/app/api/cron/outbox). Downtime prompts are queued here,
-- by a trigger, so every path that opens, closes or corrects an event asks the customer; the
-- reminders job (apps/web/src/app/api/cron/reminders) queues the rest. Customer replies arrive
-- at the webhook (apps/web/src/app/api/whatsapp), which calls public.whatsapp_reply.

-- ── Settings ──────────────────────────────────────────────────────────────────
-- Off until the org has a WhatsApp number and Meta has approved the templates.
alter table public.orgs add column whatsapp_enabled boolean not null default false;
grant update (whatsapp_enabled) on public.orgs to authenticated;

-- Owners with a number get the immediate alerts and the daily digest.
alter table public.org_members add column phone_whatsapp text check (phone_whatsapp ~ '^\+[1-9][0-9]{7,14}$'); -- E.164

-- Sets a member's WhatsApp number, or clears it when p_phone is null. Members set their own,
-- owners anyone's (org_members updates are otherwise owner-only).
create function public.set_member_phone(p_org uuid, p_user uuid, p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (private.is_owner(p_org) or (p_user = (select auth.uid()) and private.is_member(p_org))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update public.org_members set phone_whatsapp = nullif(trim(p_phone), '')
    where org_id = p_org and user_id = p_user;
  if not found then
    raise exception 'member not found' using errcode = 'P0002';
  end if;
end $$;

-- ── Outbox ────────────────────────────────────────────────────────────────────
-- `template` is the app's message key (apps/web/src/lib/whatsapp/templates.ts maps it to the
-- Meta template); `payload` holds raw values, formatted when the message is sent.
alter table public.notifications
  add column dedupe_key text,             -- scheduled reminders: at most one row per key
  add column provider_message_id text,    -- Meta's message id (wamid), for statuses and replies
  add column delivered_at timestamptz,
  add column read_at timestamptz,
  add column replied_at timestamptz;      -- the customer answered this prompt

create unique index notifications_dedupe_idx on public.notifications (org_id, dedupe_key);
create unique index notifications_provider_idx on public.notifications (provider_message_id);
create index notifications_related_idx on public.notifications (related_id, created_at desc);
create index notifications_org_idx on public.notifications (org_id, created_at desc);
create index notifications_lease_idx on public.notifications (send_after) where status = 'sending';

-- Templates that ask the customer to confirm or dispute a downtime event.
create function private.is_downtime_prompt(p_template text) returns boolean
language sql immutable set search_path = '' as $$
  select p_template in ('downtime_opened', 'downtime_closed', 'downtime_corrected', 'downtime_reminder');
$$;

-- Hands the sender up to p_limit messages that are due. Each one is leased for 10 minutes: a
-- sender that dies mid-send leaves the row in 'sending', and the next run takes it again.
create function public.claim_notifications(p_limit integer) returns setof public.notifications
language sql security definer set search_path = '' as $$
  update public.notifications n
    set status = 'sending', attempts = n.attempts + 1, send_after = now() + interval '10 minutes'
  where n.id in (
    select q.id from public.notifications q
    where q.status in ('queued', 'sending') and q.send_after <= now()
    order by q.send_after, q.created_at
    limit greatest(p_limit, 0)
    for update skip locked
  )
  returning n.*;
$$;

-- ── Downtime: what the customer said ──────────────────────────────────────────
alter table public.downtime_events
  add column customer_replied_at timestamptz, -- when the customer confirmed or disputed over WhatsApp
  add column customer_note text;              -- what the customer wrote after disputing

-- Phase 4's rules, plus: only the webhook (no signed-in user) writes the customer's reply.
create or replace function private.before_downtime_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Confirming or disputing is the customer's answer (webhook, service role) or the owner's call.
  if (select auth.uid()) is not null and not private.is_owner(new.org_id)
     and new.customer_status is distinct from (case when tg_op = 'UPDATE' then old.customer_status else 'pending' end) then
    raise exception 'only the owner can confirm or dispute downtime' using errcode = '42501';
  end if;
  -- Nobody signed in can put words in the customer's mouth.
  if (select auth.uid()) is not null then
    new.customer_replied_at := case when tg_op = 'UPDATE' then old.customer_replied_at end;
    new.customer_note := case when tg_op = 'UPDATE' then old.customer_note end;
  end if;

  if tg_op = 'INSERT' then
    -- The contract the machine was on when it stopped.
    if new.contract_id is null then
      select cm.contract_id into new.contract_id
      from public.contract_machines cm
      join public.contracts c on c.id = cm.contract_id
      where cm.machine_id = new.machine_id and c.status = 'active'
        and cm.on_rent_at <= new.started_at and (cm.off_rent_at is null or cm.off_rent_at > new.started_at)
      limit 1;
    end if;
    if new.ended_at is not null then
      new.ended_received_at := coalesce(new.ended_received_at, now());
      new.ended_by := coalesce(new.ended_by, new.reported_by);
    end if;
    return new;
  end if;

  if new.ended_at is null then
    new.ended_received_at := null;
    new.ended_by := null;
  elsif old.ended_at is null then
    new.ended_received_at := now();
    new.ended_by := coalesce(new.ended_by, (select auth.uid()));
  end if;

  -- What the customer confirmed (or disputed) no longer holds once the facts change. Closing
  -- an open event is not a change of facts; the customer is asked about the close separately.
  if new.customer_status = old.customer_status and old.customer_status <> 'pending'
     and (new.started_at <> old.started_at or new.reason_code <> old.reason_code
          or (old.ended_at is not null and new.ended_at is distinct from old.ended_at)) then
    new.customer_status := 'pending';
    new.customer_replied_at := null;
  end if;
  return new;
end $$;

-- Queues a confirmation prompt to the customer whose contract the event is on, when the org
-- sends WhatsApp and the customer has a number. The payload keeps the facts the customer is
-- asked about, so a reply to an outdated message can't confirm newer facts.
create function private.enqueue_downtime_prompt(e public.downtime_events, p_template text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  info record;
begin
  select o.name as org, o.timezone, m.name as machine, cu.name as customer, cu.phone_whatsapp as phone
    into info
    from public.orgs o
    join public.machines m on m.id = e.machine_id
    join public.contracts c on c.id = e.contract_id
    join public.customers cu on cu.id = c.customer_id
    where o.id = e.org_id and o.whatsapp_enabled;
  if not found or info.phone is null then
    return;
  end if;
  -- An unsent prompt about this event is out of date now; only the newest one goes out.
  update public.notifications set status = 'cancelled'
    where related_id = e.id and status = 'queued' and private.is_downtime_prompt(template);
  insert into public.notifications (org_id, channel, template, "to", payload, related_id)
  values (e.org_id, 'whatsapp', p_template, info.phone, jsonb_build_object(
    'event_id', e.id, 'org', info.org, 'timezone', info.timezone, 'machine', info.machine,
    'customer', info.customer, 'started_at', e.started_at, 'ended_at', e.ended_at, 'reason_code', e.reason_code
  ), e.id);
end $$;

create function private.after_downtime_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_template text;
begin
  if tg_op = 'DELETE' then
    update public.notifications set status = 'cancelled'
      where related_id = old.id and status = 'queued' and private.is_downtime_prompt(template);
    return old;
  end if;

  if tg_op = 'INSERT' then
    v_template := case when new.ended_at is null then 'downtime_opened' else 'downtime_closed' end;
  elsif new.started_at <> old.started_at or new.reason_code <> old.reason_code
        or new.contract_id is distinct from old.contract_id
        or (old.ended_at is not null and new.ended_at is distinct from old.ended_at) then
    v_template := 'downtime_corrected';
  elsif old.ended_at is null and new.ended_at is not null then
    v_template := 'downtime_closed';
  else
    return new; -- notes, photo, the customer's answer: nothing to ask about
  end if;
  perform private.enqueue_downtime_prompt(new, v_template);
  return new;
end $$;

create trigger whatsapp_prompt after insert or update or delete on public.downtime_events
  for each row execute function private.after_downtime_write();

-- Whether a prompt still describes the event. A prompt sent while the event was open asked
-- about its start; closing it later doesn't make that answer outdated.
create function private.prompt_matches(p jsonb, e public.downtime_events) returns boolean
language sql stable set search_path = '' as $$
  select (p ->> 'started_at')::timestamptz = e.started_at
     and p ->> 'reason_code' = e.reason_code
     and (p ->> 'ended_at' is null or (p ->> 'ended_at')::timestamptz is not distinct from e.ended_at);
$$;

-- Queues the same message to every owner of the org who has a WhatsApp number.
create function private.enqueue_owner_alert(p_org uuid, p_payload jsonb, p_related uuid, p_dedupe text) returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (org_id, channel, template, "to", payload, related_id, dedupe_key)
  select m.org_id, 'whatsapp', 'owner_alert', m.phone_whatsapp,
         p_payload || jsonb_build_object('org', o.name, 'timezone', o.timezone), p_related,
         case when p_dedupe is not null then p_dedupe || ':' || m.phone_whatsapp end
  from public.org_members m
  join public.orgs o on o.id = m.org_id
  where m.org_id = p_org and m.role = 'owner' and m.phone_whatsapp is not null and o.whatsapp_enabled
  on conflict (org_id, dedupe_key) do nothing;
$$;

-- ── Webhook ───────────────────────────────────────────────────────────────────
-- Every inbound message, by WhatsApp message id: Meta retries webhooks, and a retry must not
-- answer twice.
create table private.whatsapp_inbound (
  id text primary key,
  from_phone text not null,
  payload text,
  body text,
  result jsonb,
  received_at timestamptz not null default now()
);
revoke all on private.whatsapp_inbound from public, anon, authenticated;

-- A customer's message. Quick-reply buttons carry "dt:{notification id}:c" (Confirmar) or
-- ":d" (No estoy de acuerdo); p_from is the sender in E.164 and must be the number the prompt
-- went to. Free text after a dispute becomes the customer's note on that event. Returns what
-- happened: {result: confirmed | disputed | outdated | unknown | note | ignored | duplicate}.
create function public.whatsapp_reply(p_message_id text, p_from text, p_payload text, p_text text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  n public.notifications;
  e public.downtime_events;
  v_answer public.confirmation_status;
  v_result jsonb;
  v_text text := nullif(left(trim(p_text), 2000), '');
begin
  insert into private.whatsapp_inbound (id, from_phone, payload, body)
    values (p_message_id, p_from, p_payload, v_text)
    on conflict (id) do nothing;
  if not found then
    return jsonb_build_object('result', 'duplicate');
  end if;

  if p_payload ~ '^dt:[0-9a-f-]{36}:[cd]$' then
    select * into n from public.notifications
      where id = substring(p_payload from 4 for 36)::uuid and private.is_downtime_prompt(template);
    if found and n."to" = p_from then
      select * into e from public.downtime_events where id = n.related_id for update;
    end if;

    if e.id is null then
      v_result := jsonb_build_object('result', 'unknown');
    elsif not private.prompt_matches(n.payload, e) then
      -- The event changed after this message was sent; a newer prompt has the current facts.
      v_result := jsonb_build_object('result', 'outdated', 'event_id', e.id);
      insert into public.notifications (org_id, channel, template, "to", payload, related_id)
        values (n.org_id, 'whatsapp', 'reply_outdated', p_from, jsonb_build_object('org', n.payload ->> 'org'), e.id);
    else
      v_answer := case right(p_payload, 1) when 'c' then 'confirmed' else 'disputed' end;
      perform set_config('bitacora.actor', 'whatsapp:' || p_from, true);
      update public.downtime_events set customer_status = v_answer, customer_replied_at = now() where id = e.id;
      update public.notifications set replied_at = now() where id = n.id;
      insert into public.notifications (org_id, channel, template, "to", payload, related_id)
        values (n.org_id, 'whatsapp', case v_answer when 'confirmed' then 'reply_confirmed' else 'reply_disputed' end,
                p_from, jsonb_build_object('org', n.payload ->> 'org'), e.id);
      if v_answer = 'disputed' then
        perform private.enqueue_owner_alert(e.org_id, jsonb_build_object(
          'kind', 'dispute', 'event_id', e.id, 'machine', n.payload ->> 'machine', 'customer', n.payload ->> 'customer',
          'started_at', e.started_at, 'ended_at', e.ended_at), e.id, null);
      end if;
      v_result := jsonb_build_object('result', v_answer, 'event_id', e.id);
    end if;

  elsif v_text is not null then
    -- The newest dispute this number sent in the last day, if any.
    select ev.* into e
      from public.notifications pn
      join public.downtime_events ev on ev.id = pn.related_id
      where pn."to" = p_from and pn.replied_at > now() - interval '24 hours'
        and private.is_downtime_prompt(pn.template) and ev.customer_status = 'disputed'
      order by pn.replied_at desc
      limit 1
      for update of ev;
    if found then
      perform set_config('bitacora.actor', 'whatsapp:' || p_from, true);
      update public.downtime_events
        set customer_note = left(coalesce(customer_note || E'\n', '') || v_text, 4000)
        where id = e.id;
      -- One thank-you per dispute, not one per message.
      if e.customer_note is null then
        insert into public.notifications (org_id, channel, template, "to", payload, related_id)
          select e.org_id, 'whatsapp', 'reply_note', p_from, jsonb_build_object('org', o.name), e.id
          from public.orgs o where o.id = e.org_id;
      end if;
      v_result := jsonb_build_object('result', 'note', 'event_id', e.id);
    else
      v_result := jsonb_build_object('result', 'ignored');
    end if;
  else
    v_result := jsonb_build_object('result', 'ignored');
  end if;

  update private.whatsapp_inbound set result = v_result where id = p_message_id;
  return v_result;
end $$;

-- A delivery status from Meta for a message we sent: sent, delivered, read or failed.
create function public.whatsapp_status(p_message_id text, p_status text, p_at timestamptz, p_error text default null) returns void
language sql security definer set search_path = '' as $$
  update public.notifications set
    delivered_at = case when p_status in ('delivered', 'read') then coalesce(delivered_at, p_at) else delivered_at end,
    read_at = case when p_status = 'read' then coalesce(read_at, p_at) else read_at end,
    status = case when p_status = 'failed' then 'failed'::public.notification_status else status end,
    last_error = case when p_status = 'failed' then coalesce(p_error, 'failed') else last_error end
  where provider_message_id = p_message_id;
$$;

-- The policy's "no reply" rule says to confirm when the customer doesn't answer in time. Only
-- confirms if the event is still pending and still matches what the prompt asked about.
create function public.auto_confirm_downtime(p_notification uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  n public.notifications;
  e public.downtime_events;
begin
  select * into n from public.notifications where id = p_notification and private.is_downtime_prompt(template);
  if not found then
    return false;
  end if;
  select * into e from public.downtime_events where id = n.related_id for update;
  if not found or e.customer_status <> 'pending' or not private.prompt_matches(n.payload, e) then
    return false;
  end if;
  perform set_config('bitacora.actor', 'whatsapp:auto_confirm', true);
  update public.downtime_events set customer_status = 'confirmed' where id = e.id;
  return true;
end $$;

-- ── Grants ────────────────────────────────────────────────────────────────────
revoke all on function
  public.claim_notifications(integer),
  public.whatsapp_reply(text, text, text, text),
  public.whatsapp_status(text, text, timestamptz, text),
  public.auto_confirm_downtime(uuid)
from public, anon, authenticated;
grant execute on function
  public.claim_notifications(integer),
  public.whatsapp_reply(text, text, text, text),
  public.whatsapp_status(text, text, timestamptz, text),
  public.auto_confirm_downtime(uuid)
to service_role;

revoke all on function public.set_member_phone(uuid, uuid, text) from public, anon;
grant execute on function public.set_member_phone(uuid, uuid, text) to authenticated;

-- The reminders job computes service due dates with the service role.
grant execute on function public.meter_points(uuid, timestamptz, uuid) to service_role;
