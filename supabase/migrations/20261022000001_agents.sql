-- Phase 8: agents. Agents read, draft and propose; the billing engine calculates; a person
-- approves anything that touches money. The runtime (packages/agents) runs every model call
-- through the tables here: a monthly token cap per plan, usage metered per call, every tool
-- call in the audit log as agent:<name>, and everything an agent wants written lands in
-- public.agent_drafts until someone in the org applies or dismisses it.

-- ── Which agents an org runs ──────────────────────────────────────────────────
-- An agent runs only when the org's plan includes it (plans.agents) and an owner turned it on.
-- Off by default: each one spends money on every call.
create function private.agent_names() returns text[]
language sql immutable set search_path = '' as $$
  select array['policy_setup', 'field_reporter', 'customer_assistant', 'excel_import', 'billing_reviewer', 'collections', 'owner_copilot'];
$$;

alter table public.orgs
  add column agents_enabled text[] not null default '{}' check (agents_enabled <@ private.agent_names()),
  -- Collections may offer a payment plan only within these limits; 0 installments means never.
  add column payment_plan_max_installments integer not null default 0 check (payment_plan_max_installments between 0 and 12),
  add column payment_plan_max_days integer not null default 60 check (payment_plan_max_days between 7 and 365);
grant update (agents_enabled, payment_plan_max_installments, payment_plan_max_days) on public.orgs to authenticated;

-- ── Sessions: one conversation or one job ─────────────────────────────────────
create table public.agent_sessions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  agent text not null check (agent = any (private.agent_names())),
  channel text not null check (channel in ('dashboard', 'whatsapp', 'job')),
  -- Who it's with: user:<uuid>, a WhatsApp number in E.164, or the job's subject (run:<uuid>).
  subject text not null,
  -- The conversation as the API sees it, so the next message continues it. Long threads are
  -- summarized into `summary` and the transcript restarts.
  messages jsonb not null default '[]' check (jsonb_typeof(messages) = 'array'),
  summary text,
  status text not null default 'active' check (status in ('active', 'done', 'failed', 'capped')),
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_microusd bigint not null default 0,
  tool_calls integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, id)
);
create index agent_sessions_org_idx on public.agent_sessions (org_id, updated_at desc);
create index agent_sessions_subject_idx on public.agent_sessions (org_id, agent, subject, updated_at desc);

-- ── Usage: one row per model call ─────────────────────────────────────────────
-- Cost is priced when the call is made (packages/agents/src/pricing.ts), so a later price
-- change never rewrites history. counted_tokens is what the plan cap counts: everything the
-- call processed, with cache reads at a tenth (that's how they're billed).
create table public.agent_usage (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  -- An agent, or photo_check for the Phase 5 photo reader (metered, not capped).
  agent text not null check (agent = any (private.agent_names() || 'photo_check'::text)),
  session_id uuid references public.agent_sessions (id) on delete set null,
  model text not null,
  batch boolean not null default false,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  cache_write_tokens integer not null default 0 check (cache_write_tokens >= 0),
  cache_read_tokens integer not null default 0 check (cache_read_tokens >= 0),
  counted_tokens integer not null check (counted_tokens >= 0),
  cost_microusd bigint not null check (cost_microusd >= 0),
  at timestamptz not null default now()
);
create index agent_usage_org_at_idx on public.agent_usage (org_id, at desc);

-- Tokens an org's agents used this calendar month, in the org's time zone.
create function private.agent_tokens_this_month(p_org uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(u.counted_tokens), 0)::bigint
  from public.agent_usage u
  join public.orgs o on o.id = u.org_id
  where u.org_id = p_org and u.agent <> 'photo_check'
    and u.at >= (date_trunc('month', now() at time zone o.timezone) at time zone o.timezone);
$$;

-- Whether an agent may make another call for an org, and why not:
-- {allowed, reason: null | not_in_plan | disabled | cap_reached, used, cap}.
create function public.agent_budget(p_org uuid, p_agent text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_agents text[];
  v_enabled text[];
  v_cap bigint;
  v_used bigint;
  v_reason text;
begin
  if (select auth.uid()) is not null and not private.is_member(p_org) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select p.agents, o.agents_enabled, p.monthly_ai_tokens into v_agents, v_enabled, v_cap
    from public.orgs o join public.plans p on p.id = o.plan_id where o.id = p_org;
  if not found then
    raise exception 'org not found' using errcode = 'P0002';
  end if;
  v_used := private.agent_tokens_this_month(p_org);
  v_reason := case
    when not p_agent = any (v_agents) then 'not_in_plan'
    when not p_agent = any (v_enabled) then 'disabled'
    when v_used >= v_cap then 'cap_reached'
  end;
  return jsonb_build_object('allowed', v_reason is null, 'reason', v_reason, 'used', v_used, 'cap', v_cap);
end $$;

-- Usage per org, month (org time zone) and agent, for Ajustes → Asistentes and the admin screen.
create view public.agent_usage_monthly with (security_invoker = true) as
select
  u.org_id,
  (date_trunc('month', u.at at time zone o.timezone))::date as month,
  u.agent,
  count(*)::integer as calls,
  sum(u.input_tokens + u.cache_write_tokens + u.cache_read_tokens)::bigint as input_tokens,
  sum(u.output_tokens)::bigint as output_tokens,
  sum(u.counted_tokens)::bigint as counted_tokens,
  sum(u.cost_microusd)::bigint as cost_microusd
from public.agent_usage u
join public.orgs o on o.id = u.org_id
group by u.org_id, 2, u.agent;

-- ── Drafts: everything an agent proposes ──────────────────────────────────────
--   downtime            {action: down, machine_id, started_at, ended_at?, reason_code, notes?}
--                       {action: up, machine_id, ended_at}
--   reading             {machine_id, kind, hour_meter, read_at, notes?, photo_path?, photo_check?}
--   policy              {config, explanation}                       applied in the policy editor
--   import_mapping      {mapping, date_order, notes}                applied in the importer
--   handoff             {customer_id, question, summary}            the owner answers the customer
--   run_review          {fingerprint, total_cents, findings: [...]} advisory, on the billing run
--   collection_message  {contract_id, customer_id, phone, body, payment_plan?}  the owner sends it
create table public.agent_drafts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  agent text not null check (agent = any (private.agent_names())),
  session_id uuid references public.agent_sessions (id) on delete set null,
  kind text not null check (kind in ('downtime', 'reading', 'policy', 'import_mapping', 'handoff', 'run_review', 'collection_message')),
  status text not null default 'pending' check (status in ('pending', 'applied', 'dismissed')),
  -- One line in Spanish for the owner: "Retro 3 detenida desde 10:00 (reparación)".
  summary text not null check (length(trim(summary)) > 0),
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  related_id uuid,  -- the machine, run, contract or customer it's about
  -- What started it: the WhatsApp number, user:<uuid>, or the job.
  source text,
  reported_by uuid references auth.users (id) on delete set null, -- the member who sent a field report
  result_id uuid,   -- the record created when applied
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status = 'pending') = (reviewed_at is null))
);
create index agent_drafts_pending_idx on public.agent_drafts (org_id, created_at desc) where status = 'pending';
create index agent_drafts_related_idx on public.agent_drafts (related_id, created_at desc);

-- ── Jobs: agent work that runs in the background ──────────────────────────────
-- The WhatsApp webhook answers Meta at once and queues the message here; the job runs right
-- after the response, and /api/cron/agents picks up anything that didn't finish.
create table public.agent_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  agent text not null check (agent = any (private.agent_names())),
  input jsonb not null check (jsonb_typeof(input) = 'object'),
  dedupe_key text unique,  -- the WhatsApp message id: a webhook retry must not run twice
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  attempts integer not null default 0,
  run_after timestamptz not null default now(),
  last_error text,
  session_id uuid references public.agent_sessions (id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index agent_jobs_queue_idx on public.agent_jobs (run_after) where status in ('queued', 'running');

-- Leases due jobs for 5 minutes, like claim_notifications: a runner that dies leaves the job
-- 'running' and the next run takes it again. p_ids limits the claim to those jobs.
create function public.claim_agent_jobs(p_limit integer, p_ids uuid[] default null) returns setof public.agent_jobs
language sql security definer set search_path = '' as $$
  update public.agent_jobs j
    set status = 'running', attempts = j.attempts + 1, run_after = now() + interval '5 minutes'
  where j.id in (
    select q.id from public.agent_jobs q
    where q.status in ('queued', 'running') and q.run_after <= now()
      and (p_ids is null or q.id = any (p_ids))
    order by q.run_after, q.created_at
    limit greatest(p_limit, 0)
    for update skip locked
  )
  returning j.*;
$$;

-- Message Batches the billing reviewer submitted and hasn't collected yet.
create table public.agent_batches (
  id text primary key,      -- Anthropic's batch id
  agent text not null check (agent = any (private.agent_names())),
  -- custom_id → {org_id, run_id, fingerprint, total_cents}
  requests jsonb not null check (jsonb_typeof(requests) = 'object'),
  status text not null default 'in_progress' check (status in ('in_progress', 'ended', 'failed')),
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

-- ── RLS ───────────────────────────────────────────────────────────────────────
-- Usage, transcripts (which hold customer conversations) and jobs are for owners to read.
-- Drafts are for every member to see; owners resolve them through the functions below.
-- Batches are the server's alone. No policy lets a signed-in user write any of these.
alter table public.agent_sessions enable row level security;
alter table public.agent_usage enable row level security;
alter table public.agent_drafts enable row level security;
alter table public.agent_jobs enable row level security;
alter table public.agent_batches enable row level security;

create policy agent_sessions_select on public.agent_sessions for select to authenticated using (private.is_owner(org_id));
create policy agent_usage_select on public.agent_usage for select to authenticated using (private.is_owner(org_id));
create policy agent_drafts_select on public.agent_drafts for select to authenticated using (private.is_member(org_id));
create policy agent_jobs_select on public.agent_jobs for select to authenticated using (private.is_owner(org_id));

revoke all on public.agent_usage_monthly from anon;
grant select on public.agent_usage_monthly to authenticated;

create trigger audit after insert or update or delete on public.agent_drafts
  for each row execute function private.audit();

-- ── Readings: a photo check the agent ran on a WhatsApp photo ─────────────────
-- Phase 5's rule stays: a signed-in member can't write what the photo reader saw. Applying a
-- reading draft (an owner, signed in) carries the check the server ran when the photo
-- arrived, so apply_agent_draft opens that one door with a transaction-local setting that
-- no API client can set.
create or replace function private.before_reading_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  trusted boolean := coalesce(current_setting('bitacora.trusted_photo_check', true), '') = 'on';
begin
  if auth.uid() is not null and not trusted then
    if tg_op = 'INSERT' then
      new.photo_check := null;
      new.flags := '{}';
      new.reviewed_at := null;
    else
      new.photo_check := old.photo_check;
      new.flags := array_remove(new.flags, 'photo_mismatch')
        || case when 'photo_mismatch' = any(old.flags) then '{photo_mismatch}'::text[] else '{}'::text[] end;
      if new.reviewed_at is distinct from old.reviewed_at and not private.is_owner(new.org_id) then
        new.reviewed_at := old.reviewed_at;
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' or new.machine_id <> old.machine_id or new.read_at <> old.read_at then
    if tg_op = 'INSERT' and new.contract_id is null
       or tg_op = 'UPDATE' and new.contract_id is not distinct from old.contract_id then
      new.contract_id := private.reading_contract(new.machine_id, new.read_at);
    end if;
  end if;
  new.flags := private.merge_reading_flags(
    new.flags, private.reading_flags(new.machine_id, new.id, new.kind, new.read_at, new.hour_meter));
  if tg_op = 'UPDATE' and new.flags is distinct from old.flags then
    new.reviewed_at := null;
  end if;
  return new;
end $$;

-- ── Applying and dismissing drafts ────────────────────────────────────────────
-- Applies a field report (downtime or reading) as the signed-in owner, with any corrections the
-- owner made in p_patch merged over the agent's payload. The record keeps WhatsApp as its source
-- and the member who sent it as the reporter. Everything else an agent drafts is applied in
-- the app (the policy editor, the importer, sending a message) and then marked with
-- resolve_agent_draft. Returns the new or closed record's id.
create function public.apply_agent_draft(p_draft uuid, p_patch jsonb default '{}') returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  d public.agent_drafts;
  p jsonb;
  v_id uuid;
  v_at timestamptz;
  v_machine uuid;
  ev public.downtime_events;
begin
  select * into d from public.agent_drafts where id = p_draft for update;
  if not found or not private.is_owner(d.org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if d.status <> 'pending' then
    raise exception 'this proposal was already resolved' using errcode = 'P0001', hint = 'draft_resolved';
  end if;
  if d.kind not in ('downtime', 'reading') then
    raise exception 'this proposal is applied in the app' using errcode = 'P0001', hint = 'draft_kind';
  end if;
  p := d.payload || coalesce(p_patch, '{}');
  v_machine := (p ->> 'machine_id')::uuid;
  if not exists (select 1 from public.machines where id = v_machine and org_id = d.org_id) then
    raise exception 'machine not found' using errcode = 'P0002';
  end if;

  if d.kind = 'downtime' and p ->> 'action' = 'down' then
    if p ->> 'reason_code' is null
       or p ->> 'reason_code' not in ('repair', 'parts', 'customer_damage', 'weather', 'maintenance', 'other') then
      raise exception 'unknown reason' using errcode = '23514';
    end if;
    insert into public.downtime_events (org_id, machine_id, started_at, ended_at, reason_code, notes, reported_by, source)
      values (d.org_id, v_machine, (p ->> 'started_at')::timestamptz, (p ->> 'ended_at')::timestamptz,
              p ->> 'reason_code', nullif(left(trim(p ->> 'notes'), 1000), ''), d.reported_by, 'whatsapp')
      returning id into v_id;

  elsif d.kind = 'downtime' and p ->> 'action' = 'up' then
    v_at := (p ->> 'ended_at')::timestamptz;
    select * into ev from public.downtime_events where machine_id = v_machine and ended_at is null for update;
    if not found then
      raise exception 'the machine has no open downtime' using errcode = 'P0001', hint = 'no_open_downtime';
    end if;
    if v_at is null or v_at < ev.started_at then
      raise exception 'the downtime cannot end before it started' using errcode = '23514';
    end if;
    update public.downtime_events set ended_at = v_at, ended_by = coalesce(d.reported_by, (select auth.uid()))
      where id = ev.id;
    v_id := ev.id;

  elsif d.kind = 'reading' then
    insert into public.usage_readings (org_id, machine_id, kind, read_at, hour_meter, recorded_by, source, notes, photo_path)
      values (d.org_id, v_machine, (p ->> 'kind')::public.reading_kind, (p ->> 'read_at')::timestamptz,
              round((p ->> 'hour_meter')::numeric, 1), d.reported_by, 'whatsapp',
              nullif(left(trim(p ->> 'notes'), 1000), ''), p ->> 'photo_path')
      returning id into v_id;
    if jsonb_typeof(p -> 'photo_check') = 'object' then
      perform set_config('bitacora.trusted_photo_check', 'on', true);
      -- The typed value the check compared against may have been corrected by the owner.
      update public.usage_readings
        set photo_check = p -> 'photo_check',
            flags = case
              when p -> 'photo_check' ->> 'verification' = 'mismatch'
                   and (p -> 'photo_check' ->> 'typed')::numeric = round((p ->> 'hour_meter')::numeric, 1) then
                (select coalesce(array_agg(distinct f order by f), '{}') from unnest(flags || '{photo_mismatch}'::text[]) f)
              else flags
            end
        where id = v_id;
      perform set_config('bitacora.trusted_photo_check', '', true);
    end if;

  else
    raise exception 'unknown downtime action' using errcode = '23514';
  end if;

  update public.agent_drafts
    set status = 'applied', result_id = v_id, reviewed_by = (select auth.uid()), reviewed_at = now(),
        payload = p
    where id = d.id;
  return v_id;
end $$;

-- Marks a pending draft applied (after the app applied it, with what it created) or dismissed.
-- Owners only; a run review can be dismissed by any owner, like the rest.
create function public.resolve_agent_draft(p_draft uuid, p_status text, p_result uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  d public.agent_drafts;
begin
  select * into d from public.agent_drafts where id = p_draft for update;
  if not found or not private.is_owner(d.org_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_status not in ('applied', 'dismissed') then
    raise exception 'unknown status' using errcode = '22023';
  end if;
  if d.status <> 'pending' then
    raise exception 'this proposal was already resolved' using errcode = 'P0001', hint = 'draft_resolved';
  end if;
  if p_status = 'applied' and d.kind in ('downtime', 'reading') then
    raise exception 'field reports are applied with apply_agent_draft' using errcode = 'P0001', hint = 'draft_kind';
  end if;
  update public.agent_drafts
    set status = p_status, result_id = p_result, reviewed_by = (select auth.uid()), reviewed_at = now()
    where id = d.id;
end $$;

-- ── WhatsApp: who wrote ────────────────────────────────────────────────────────
-- A free-text message that isn't a reply to a downtime prompt goes to an agent. A member of an
-- org that sends WhatsApp is a field report (field_reporter); a customer is a question
-- (customer_assistant). A number known to several orgs belongs to the one that messaged it
-- last, else the one with its most recent active contract. Null when nobody knows the number.
create function public.whatsapp_route(p_from text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (
      select jsonb_build_object('kind', 'member', 'org_id', m.org_id, 'user_id', m.user_id, 'role', m.role, 'name', m.display_name)
      from public.org_members m
      join public.orgs o on o.id = m.org_id and o.whatsapp_enabled
      where m.phone_whatsapp = p_from
      order by (select max(n.created_at) from public.notifications n where n.org_id = m.org_id and n."to" = p_from) desc nulls last,
               m.created_at
      limit 1
    ),
    (
      select jsonb_build_object('kind', 'customer', 'org_id', c.org_id, 'customer_id', c.id, 'name', c.name)
      from public.customers c
      join public.orgs o on o.id = c.org_id and o.whatsapp_enabled
      where c.phone_whatsapp = p_from
      order by (select max(n.created_at) from public.notifications n where n.org_id = c.org_id and n."to" = p_from) desc nulls last,
               (select max(k.start_at) from public.contracts k where k.customer_id = c.id and k.status = 'active') desc nulls last,
               c.created_at desc
      limit 1
    )
  );
$$;

-- ── Grants ────────────────────────────────────────────────────────────────────
revoke all on function public.claim_agent_jobs(integer, uuid[]), public.whatsapp_route(text) from public, anon, authenticated;
grant execute on function public.claim_agent_jobs(integer, uuid[]), public.whatsapp_route(text) to service_role;

revoke all on function
  public.agent_budget(uuid, text),
  public.apply_agent_draft(uuid, jsonb),
  public.resolve_agent_draft(uuid, text, uuid)
from public, anon;
grant execute on function
  public.agent_budget(uuid, text),
  public.apply_agent_draft(uuid, jsonb),
  public.resolve_agent_draft(uuid, text, uuid)
to authenticated, service_role;
