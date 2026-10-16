-- Phase 4: downtime reporting. Field staff report from the machine's QR page with a PIN; the
-- page posts to a server route that calls the qr_* functions below with the service role.
-- Owners and staff also open, edit and close events from the dashboard (RLS + triggers here).

create extension if not exists btree_gist with schema extensions;

-- ── Staff PINs ────────────────────────────────────────────────────────────────
-- Hashes live outside the API schema so no client can read them: a 4–6 digit PIN falls to an
-- offline brute force in seconds. org_members only records when the PIN was set.
alter table public.org_members drop column pin_hash;
alter table public.org_members add column pin_set_at timestamptz;

create table private.member_pins (
  org_id uuid not null,
  user_id uuid not null,
  pin_hash text not null,
  primary key (org_id, user_id),
  foreign key (org_id, user_id) references public.org_members (org_id, user_id) on delete cascade
);
revoke all on private.member_pins from public, anon, authenticated;

-- Sets a member's PIN, or removes it when p_pin is null. Members set their own, owners anyone's.
-- The PIN alone says who is reporting, so two members of an org can't share one.
create function public.set_member_pin(p_org uuid, p_user uuid, p_pin text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not (private.is_owner(p_org) or (p_user = (select auth.uid()) and private.is_member(p_org))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.org_members where org_id = p_org and user_id = p_user) then
    raise exception 'member not found' using errcode = 'P0002';
  end if;

  if p_pin is null then
    delete from private.member_pins where org_id = p_org and user_id = p_user;
    update public.org_members set pin_set_at = null where org_id = p_org and user_id = p_user;
    return;
  end if;
  if p_pin !~ '^[0-9]{4,6}$' then
    raise exception 'a PIN is 4 to 6 digits' using errcode = 'P0001', hint = 'pin_format';
  end if;
  -- 1111, 1234, 9876…: the first ones anyone tries.
  if p_pin ~ '^(.)\1+$' or position(p_pin in '01234567890') > 0 or position(p_pin in '09876543210') > 0 then
    raise exception 'that PIN is too easy to guess' using errcode = 'P0001', hint = 'pin_weak';
  end if;
  if exists (
    select 1 from private.member_pins mp
    where mp.org_id = p_org and mp.user_id <> p_user and mp.pin_hash = extensions.crypt(p_pin, mp.pin_hash)
  ) then
    raise exception 'PIN already in use' using errcode = 'P0001', hint = 'pin_taken';
  end if;

  insert into private.member_pins (org_id, user_id, pin_hash)
    values (p_org, p_user, extensions.crypt(p_pin, extensions.gen_salt('bf', 8)))
    on conflict (org_id, user_id) do update set pin_hash = excluded.pin_hash;
  update public.org_members set pin_set_at = now() where org_id = p_org and user_id = p_user;
end $$;

-- ── Downtime events ───────────────────────────────────────────────────────────
alter table public.downtime_events
  alter column reported_by set default auth.uid(),
  add column ended_received_at timestamptz, -- when the server learned the event ended
  add column ended_by uuid references auth.users (id) on delete set null;

-- Events on one machine never overlap, or the same hours would be credited twice. An open
-- event (ended_at null) runs to infinity.
alter table public.downtime_events add constraint downtime_no_overlap
  exclude using gist (machine_id with =, tstzrange(started_at, ended_at) with &&);

create function private.before_downtime_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Confirming or disputing is the customer's answer (Phase 5 webhook, service role) or the owner's call.
  if (select auth.uid()) is not null and not private.is_owner(new.org_id)
     and new.customer_status is distinct from (case when tg_op = 'UPDATE' then old.customer_status else 'pending' end) then
    raise exception 'only the owner can confirm or dispute downtime' using errcode = '42501';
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
  -- an open event is not a change of facts; Phase 5 asks the customer about the close.
  if new.customer_status = old.customer_status and old.customer_status <> 'pending'
     and (new.started_at <> old.started_at or new.reason_code <> old.reason_code
          or (old.ended_at is not null and new.ended_at is distinct from old.ended_at)) then
    new.customer_status := 'pending';
  end if;
  return new;
end $$;

create trigger before_write before insert or update on public.downtime_events
  for each row execute function private.before_downtime_write();

-- ── QR reporter ───────────────────────────────────────────────────────────────
-- Failed attempts (bad PIN or unknown token), for rate limiting by token and by IP.
create table private.qr_failures (
  id bigint generated always as identity primary key,
  token text not null,
  ip text not null,
  at timestamptz not null default now()
);
create index qr_failures_token_idx on private.qr_failures (token, at);
create index qr_failures_ip_idx on private.qr_failures (ip, at);

-- Every accepted report and what it did. The id is generated on the device, so a report resent
-- after a lost response (or synced twice from the offline queue) is answered, not applied again.
create table private.qr_reports (
  id uuid primary key,
  machine_id uuid not null references public.machines (id) on delete cascade,
  user_id uuid not null,
  result jsonb not null,
  received_at timestamptz not null default now()
);
revoke all on private.qr_failures, private.qr_reports from public, anon, authenticated;

-- What the QR page shows; null for an unknown token.
create function public.qr_machine(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', m.name,
    'serial', m.serial,
    'category', cat.name,
    'status', m.status,
    'org', o.name,
    'timezone', o.timezone,
    'customer', (
      select cu.name
      from public.contract_machines cm
      join public.contracts c on c.id = cm.contract_id
      join public.customers cu on cu.id = c.customer_id
      where cm.machine_id = m.id and c.status = 'active'
        and cm.on_rent_at <= now() and (cm.off_rent_at is null or cm.off_rent_at > now())
      limit 1
    ),
    'open_event', (
      select jsonb_build_object('started_at', e.started_at, 'reason_code', e.reason_code)
      from public.downtime_events e
      where e.machine_id = m.id and e.ended_at is null
    )
  )
  from public.machines m
  join public.orgs o on o.id = m.org_id
  left join public.machine_categories cat on cat.id = m.category_id
  where m.qr_token = p_token;
$$;

-- A field report: p = {id, kind: "down" | "up", at, reason?, notes?}.
-- `at` is the device's clock: an offline report may arrive hours later, and the event keeps the
-- reported time while received_at / ended_received_at record the arrival. A report older than
-- what is already recorded for the machine is answered "stale" and changes nothing.
-- Returns {ok: false, error} instead of raising, so failed attempts are kept for rate limiting.
create function public.qr_report(p_token text, p_pin text, p_ip text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ip text := coalesce(nullif(trim(p_ip), ''), 'unknown');
  v_kind text := p ->> 'kind';
  v_reason text := p ->> 'reason';
  v_id uuid;
  v_at timestamptz;
  v_adjusted boolean := false;
  v_reporter uuid;
  v_last_end timestamptz;
  v_result jsonb;
  m public.machines;
  ev public.downtime_events;
begin
  if (select count(*) from private.qr_failures f where f.token = p_token and f.at > now() - interval '15 minutes') >= 5
     or (select count(*) from private.qr_failures f where f.ip = v_ip and f.at > now() - interval '15 minutes') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited');
  end if;

  -- Locking the machine serializes reports for it.
  select * into m from public.machines where qr_token = p_token for update;
  if found then
    select mp.user_id into v_reporter from private.member_pins mp
      where mp.org_id = m.org_id and mp.pin_hash = extensions.crypt(coalesce(p_pin, ''), mp.pin_hash)
      limit 1;
  end if;
  if v_reporter is null then
    delete from private.qr_failures where at < now() - interval '1 day';
    insert into private.qr_failures (token, ip) values (coalesce(p_token, ''), v_ip);
    return jsonb_build_object('ok', false, 'error', case when m.id is null then 'not_found' else 'bad_pin' end);
  end if;

  begin
    v_id := (p ->> 'id')::uuid;
    v_at := (p ->> 'at')::timestamptz;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end;
  if v_id is null or v_at is null or v_kind is null or v_kind not in ('down', 'up')
     or (v_kind = 'down' and (v_reason is null or v_reason not in ('repair', 'parts', 'customer_damage', 'weather', 'other'))) then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end if;

  select r.result into v_result from private.qr_reports r where r.id = v_id and r.machine_id = m.id;
  if found then
    return v_result || '{"duplicate": true}';
  end if;
  if m.status = 'retired' then
    return jsonb_build_object('ok', false, 'error', 'retired');
  end if;
  if v_at < now() - interval '7 days' then
    return jsonb_build_object('ok', false, 'error', 'too_old');
  end if;
  if v_at > now() then
    v_at := now(); -- the device clock is ahead
    v_adjusted := true;
  end if;

  perform set_config('bitacora.actor', 'user:' || v_reporter, true);
  select * into ev from public.downtime_events e where e.machine_id = m.id and e.ended_at is null;

  if v_kind = 'down' then
    select max(e.ended_at) into v_last_end from public.downtime_events e where e.machine_id = m.id;
    if ev.id is not null then
      v_result := jsonb_build_object('result', 'already_open');
    elsif v_last_end > v_at then
      v_result := jsonb_build_object('result', 'stale');
      ev := null;
    else
      insert into public.downtime_events (org_id, machine_id, started_at, reason_code, notes, reported_by, source)
        values (m.org_id, m.id, v_at, v_reason, nullif(left(trim(p ->> 'notes'), 1000), ''), v_reporter, 'qr')
        returning * into ev;
      v_result := jsonb_build_object('result', 'opened');
    end if;
  elsif ev.id is null then
    v_result := jsonb_build_object('result', 'not_open');
  elsif v_at < ev.started_at then
    v_result := jsonb_build_object('result', 'stale');
    ev := null;
  else
    update public.downtime_events set ended_at = v_at, ended_by = v_reporter where id = ev.id returning * into ev;
    v_result := jsonb_build_object('result', 'closed');
  end if;

  v_result := v_result || jsonb_build_object(
    'ok', true,
    'adjusted', v_adjusted,
    'org_id', m.org_id,
    'event_id', ev.id,
    'started_at', ev.started_at,
    'ended_at', ev.ended_at,
    'reason_code', ev.reason_code
  );
  insert into private.qr_reports (id, machine_id, user_id, result) values (v_id, m.id, v_reporter, v_result);
  return v_result;
end $$;

-- Attaches the photo the server route uploaded for an accepted "down" report.
create function public.qr_attach_photo(p_report uuid, p_path text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r private.qr_reports;
begin
  select * into r from private.qr_reports where id = p_report;
  if not found or r.result ->> 'result' <> 'opened' then
    return;
  end if;
  perform set_config('bitacora.actor', 'user:' || r.user_id, true);
  update public.downtime_events set photo_path = p_path
    where id = (r.result ->> 'event_id')::uuid and photo_path is null;
end $$;

-- A new QR code for a machine (a lost or copied label); the old label stops working. Owners only.
create function public.regenerate_qr_token(p_machine uuid) returns text
language plpgsql set search_path = '' as $$
declare
  token text;
begin
  update public.machines
    set qr_token = replace(translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_'), '=', '')
    where id = p_machine and private.is_owner(org_id)
    returning qr_token into token;
  if token is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return token;
end $$;

-- ── Photos ────────────────────────────────────────────────────────────────────
-- Private bucket; paths are {org_id}/{event_id}/{report_id}.jpg. Only the server route
-- (service role) uploads; members read their own org's photos through signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('downtime-photos', 'downtime-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy downtime_photos_read on storage.objects for select to authenticated
  using (
    bucket_id = 'downtime-photos'
    and (storage.foldername(name))[1] in (
      select m.org_id::text from public.org_members m where m.user_id = (select auth.uid())
    )
  );

-- ── Grants ────────────────────────────────────────────────────────────────────
revoke all on function
  public.qr_machine(text),
  public.qr_report(text, text, text, jsonb),
  public.qr_attach_photo(uuid, text)
from public, anon, authenticated;
grant execute on function
  public.qr_machine(text),
  public.qr_report(text, text, text, jsonb),
  public.qr_attach_photo(uuid, text)
to service_role;

revoke all on function public.set_member_pin(uuid, uuid, text), public.regenerate_qr_token(uuid) from public, anon;
grant execute on function public.set_member_pin(uuid, uuid, text), public.regenerate_qr_token(uuid) to authenticated;
