-- Phase 5: daily hour-meter readings and maintenance schedules.
-- Operators photograph the dashboard at the start and end of each workday; the reading comes
-- with the photo. Readings feed hour-based billing (the engine) and the service schedule
-- (packages/maintenance). The database keeps the rows, fills in the contract, flags readings
-- that look wrong (never rejecting them) and seeds a 250 h service per category.

-- ── Readings ──────────────────────────────────────────────────────────────────
create type public.reading_kind as enum ('shift_start', 'shift_end', 'manual', 'meter_reset');

alter table public.usage_readings
  add column kind public.reading_kind not null default 'manual',
  add column received_at timestamptz not null default now(),   -- when the server got it (read_at is the device clock)
  add column source public.downtime_source not null default 'dashboard', -- same origins as downtime reports
  add column photo_path text,
  -- What the photo reader saw: {hourMeter, confidence, warningLights, fuelLevelPct, notes, verification, model}.
  add column photo_check jsonb check (photo_check is null or jsonb_typeof(photo_check) = 'object'),
  add column flags text[] not null default '{}'
    check (flags <@ array['decreased', 'impossible_jump', 'off_shift_use', 'photo_mismatch']),
  add column reviewed_at timestamptz,  -- the owner looked at the flags
  add column notes text,
  add column created_at timestamptz not null default now(),
  add constraint usage_readings_org_id_id_key unique (org_id, id);

alter table public.usage_readings alter column recorded_by set default auth.uid();

create index usage_readings_flagged_idx on public.usage_readings (org_id, read_at desc)
  where cardinality(flags) > 0 and reviewed_at is null;
create index usage_readings_contract_idx on public.usage_readings (contract_id, read_at);

-- Flags computed from the reading before this one on the same machine. A tenth of an hour of
-- tolerance covers mechanical counters that only show tenths.
--   decreased:       the meter went backwards (and this is not a meter replacement)
--   impossible_jump: more hours than wall-clock hours since the previous reading
--   off_shift_use:   a shift start above the previous shift end — the machine ran outside a shift
create function private.reading_flags(p_machine uuid, p_id uuid, p_kind public.reading_kind, p_read_at timestamptz, p_hours numeric)
returns text[]
language plpgsql stable security definer set search_path = '' as $$
declare
  prev record;
  found_flags text[] := '{}';
begin
  select r.kind, r.read_at, r.hour_meter into prev
  from public.usage_readings r
  where r.machine_id = p_machine and r.id <> p_id
    and (r.read_at < p_read_at or (r.read_at = p_read_at and r.id < p_id))
  order by r.read_at desc, r.id desc
  limit 1;
  if not found or p_kind = 'meter_reset' then
    return found_flags;
  end if;
  if p_hours < prev.hour_meter then
    found_flags := found_flags || '{decreased}'::text[];
  elsif p_hours - prev.hour_meter > extract(epoch from (p_read_at - prev.read_at)) / 3600 + 0.1 then
    found_flags := found_flags || '{impossible_jump}'::text[];
  end if;
  if p_kind = 'shift_start' and prev.kind = 'shift_end' and p_hours > prev.hour_meter + 0.1 then
    found_flags := found_flags || '{off_shift_use}'::text[];
  end if;
  return found_flags;
end $$;

-- Flags set by people or the photo check stay; the computed ones are replaced.
create function private.merge_reading_flags(p_current text[], p_computed text[]) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(f order by f), '{}'::text[])
  from (
    select f from unnest(p_current) f where f not in ('decreased', 'impossible_jump', 'off_shift_use')
    union
    select f from unnest(p_computed) f
  ) s;
$$;

-- The contract the machine was on at the time of a reading: the one billing reads it from.
create function private.reading_contract(p_machine uuid, p_at timestamptz) returns uuid
language sql stable security definer set search_path = '' as $$
  select cm.contract_id
  from public.contract_machines cm
  join public.contracts c on c.id = cm.contract_id
  where cm.machine_id = p_machine and c.status in ('active', 'closed')
    and cm.on_rent_at <= p_at and (cm.off_rent_at is null or cm.off_rent_at > p_at)
  limit 1;
$$;

create function private.before_reading_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Signed-in members can't write what the photo check saw or clear its flag, and only an
  -- owner marks flags as reviewed. The QR route and qr_photo_check run without a user.
  if auth.uid() is not null then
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
    -- The contract the machine was on at the time of the reading.
    if tg_op = 'INSERT' and new.contract_id is null
       or tg_op = 'UPDATE' and new.contract_id is not distinct from old.contract_id then
      new.contract_id := private.reading_contract(new.machine_id, new.read_at);
    end if;
  end if;
  new.flags := private.merge_reading_flags(
    new.flags, private.reading_flags(new.machine_id, new.id, new.kind, new.read_at, new.hour_meter));
  if tg_op = 'UPDATE' and new.flags is distinct from old.flags then
    new.reviewed_at := null; -- new flags need a new look
  end if;
  return new;
end $$;

create trigger before_write before insert or update on public.usage_readings
  for each row execute function private.before_reading_write();

-- A reading that arrives late (offline sync) or is corrected changes what the next reading
-- should be flagged with. Only the immediate next one is touched; if its flags change, its own
-- trigger carries on down the chain, and stops as soon as nothing changes.
create function private.reflag_next_reading(p_machine uuid, p_read_at timestamptz, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  merged text[];
begin
  select id, kind, read_at, hour_meter, flags into r
  from public.usage_readings
  where machine_id = p_machine and (read_at > p_read_at or (read_at = p_read_at and id > p_id))
  order by read_at, id
  limit 1;
  if not found then return; end if;
  merged := private.merge_reading_flags(r.flags, private.reading_flags(p_machine, r.id, r.kind, r.read_at, r.hour_meter));
  if merged is distinct from r.flags then
    update public.usage_readings set flags = merged where id = r.id;
  end if;
end $$;

create function private.after_reading_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform private.reflag_next_reading(old.machine_id, old.read_at, old.id);
  else
    perform private.reflag_next_reading(new.machine_id, new.read_at, new.id);
    if tg_op = 'UPDATE' and (new.machine_id <> old.machine_id or new.read_at <> old.read_at) then
      perform private.reflag_next_reading(old.machine_id, old.read_at, old.id);
    end if;
  end if;
  return null;
end $$;

create trigger after_write after insert or update or delete on public.usage_readings
  for each row execute function private.after_reading_write();

-- Readings taken before a contract was activated, or before its rental dates were entered or
-- edited, are linked again whenever those change, so the bill finds them.
create function private.relink_readings(p_machine uuid, p_from timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.usage_readings r
    set contract_id = private.reading_contract(r.machine_id, r.read_at)
    where r.machine_id = p_machine and r.read_at >= p_from
      and r.contract_id is distinct from private.reading_contract(r.machine_id, r.read_at);
end $$;

create function private.on_rental_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  cm record;
begin
  if tg_table_name = 'contracts' then
    for cm in select machine_id, min(on_rent_at) as from_at from public.contract_machines
              where contract_id = new.id group by machine_id loop
      perform private.relink_readings(cm.machine_id, cm.from_at);
    end loop;
  elsif tg_op = 'INSERT' then
    perform private.relink_readings(new.machine_id, new.on_rent_at);
  elsif tg_op = 'DELETE' then
    perform private.relink_readings(old.machine_id, old.on_rent_at);
  else
    perform private.relink_readings(old.machine_id, least(old.on_rent_at, new.on_rent_at));
    if new.machine_id <> old.machine_id then
      perform private.relink_readings(new.machine_id, new.on_rent_at);
    end if;
  end if;
  return null;
end $$;

create trigger relink_readings after insert or delete or update of machine_id, on_rent_at, off_rent_at
  on public.contract_machines for each row execute function private.on_rental_change();
create trigger relink_readings after update of status on public.contracts
  for each row when (new.status is distinct from old.status) execute function private.on_rental_change();

update public.usage_readings r
  set contract_id = private.reading_contract(r.machine_id, r.read_at)
  where r.contract_id is null and private.reading_contract(r.machine_id, r.read_at) is not null;

-- The latest reading per machine: the current hour meter.
create view public.latest_readings with (security_invoker = true) as
  select distinct on (machine_id) id, org_id, machine_id, kind, read_at, hour_meter, flags, photo_path
  from public.usage_readings
  order by machine_id, read_at desc, id desc;
grant select on public.latest_readings to authenticated;
revoke all on public.latest_readings from anon;

-- The readings the service-due math needs, without loading a machine's whole history: the
-- first and latest reading, everything since p_since (the average-hours window), and each
-- meter_reset with the reading before it (to carry the count across a meter replacement).
create function public.meter_points(p_org uuid, p_since timestamptz, p_machine uuid default null)
returns table (machine_id uuid, read_at timestamptz, hour_meter numeric, kind public.reading_kind)
language sql stable security invoker set search_path = '' as $$
  select r.machine_id, r.read_at, r.hour_meter, r.kind
  from (
    select u.id, u.machine_id, u.read_at, u.hour_meter, u.kind,
      row_number() over (partition by u.machine_id order by u.read_at, u.id) as first_n,
      row_number() over (partition by u.machine_id order by u.read_at desc, u.id desc) as last_n,
      lead(u.kind) over (partition by u.machine_id order by u.read_at, u.id) as next_kind
    from public.usage_readings u
    where u.org_id = p_org and (p_machine is null or u.machine_id = p_machine)
  ) r
  where r.first_n = 1 or r.last_n = 1 or r.read_at >= p_since
     or r.kind = 'meter_reset' or r.next_kind = 'meter_reset'
  order by r.machine_id, r.read_at, r.id;
$$;
revoke all on function public.meter_points(uuid, timestamptz, uuid) from public, anon;
grant execute on function public.meter_points(uuid, timestamptz, uuid) to authenticated;

-- ── Maintenance ───────────────────────────────────────────────────────────────
-- A schedule belongs to a category or to one machine. A machine with schedules of its own
-- uses those instead of its category's.
create table public.maintenance_schedules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  category_id uuid,
  machine_id uuid,
  name text not null check (length(trim(name)) > 0),
  interval_hours numeric(8, 1) not null check (interval_hours > 0),
  due_soon_hours numeric(8, 1) not null default 25 check (due_soon_hours >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  check ((category_id is null) <> (machine_id is null)),
  foreign key (org_id, category_id) references public.machine_categories (org_id, id) on delete cascade,
  foreign key (org_id, machine_id) references public.machines (org_id, id) on delete cascade
);
create index maintenance_schedules_org_idx on public.maintenance_schedules (org_id);

-- A service performed. It resets the schedule's counter from its hour meter.
create table public.maintenance_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  machine_id uuid not null,
  schedule_id uuid,
  performed_at timestamptz not null,
  hour_meter numeric(10, 1) not null check (hour_meter >= 0),
  notes text,
  cost_cents integer check (cost_cents is null or cost_cents >= 0),
  photo_path text,
  recorded_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, machine_id) references public.machines (org_id, id),
  -- Only schedule_id: a plain "set null" would also null org_id, which can't be null.
  foreign key (org_id, schedule_id) references public.maintenance_schedules (org_id, id) on delete set null (schedule_id)
);
create index maintenance_events_machine_idx on public.maintenance_events (machine_id, performed_at desc);

-- Every category starts with the standard 250 h service.
create function private.seed_category_schedule() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.maintenance_schedules (org_id, category_id, name, interval_hours, due_soon_hours)
    values (new.org_id, new.id, 'Servicio 250 h', 250, 25);
  return new;
end $$;

create trigger seed_schedule after insert on public.machine_categories
  for each row execute function private.seed_category_schedule();

insert into public.maintenance_schedules (org_id, category_id, name, interval_hours, due_soon_hours)
  select org_id, id, 'Servicio 250 h', 250, 25 from public.machine_categories;

-- RLS: schedules are the owner's call; any member records a service.
alter table public.maintenance_schedules enable row level security;
create policy maintenance_schedules_select on public.maintenance_schedules for select to authenticated using (private.is_member(org_id));
create policy maintenance_schedules_insert on public.maintenance_schedules for insert to authenticated with check (private.is_owner(org_id));
create policy maintenance_schedules_update on public.maintenance_schedules for update to authenticated
  using (private.is_owner(org_id)) with check (private.is_owner(org_id));
create policy maintenance_schedules_delete on public.maintenance_schedules for delete to authenticated using (private.is_owner(org_id));

alter table public.maintenance_events enable row level security;
create policy maintenance_events_select on public.maintenance_events for select to authenticated using (private.is_member(org_id));
create policy maintenance_events_insert on public.maintenance_events for insert to authenticated with check (private.is_member(org_id));
create policy maintenance_events_update on public.maintenance_events for update to authenticated
  using (private.is_member(org_id)) with check (private.is_member(org_id));
create policy maintenance_events_delete on public.maintenance_events for delete to authenticated using (private.is_owner(org_id));

create trigger audit after insert or update or delete on public.maintenance_schedules for each row execute function private.audit();
create trigger audit after insert or update or delete on public.maintenance_events for each row execute function private.audit();

-- Records a service and, when the machine was stopped for it, the downtime, in one transaction
-- so a failed downtime never leaves a service behind (and a retry never duplicates it).
-- Runs as the caller: RLS applies to both inserts.
create function public.record_service(
  p_org uuid, p_machine uuid, p_schedule uuid, p_performed_at timestamptz, p_hour_meter numeric,
  p_notes text default null, p_cost_cents integer default null,
  p_down_from timestamptz default null, p_down_to timestamptz default null
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
begin
  if (p_down_from is null) <> (p_down_to is null) or p_down_to <= p_down_from then
    raise exception 'downtime needs a start before its end' using errcode = '23514';
  end if;
  insert into public.maintenance_events (org_id, machine_id, schedule_id, performed_at, hour_meter, notes, cost_cents)
    values (p_org, p_machine, p_schedule, p_performed_at, round(p_hour_meter, 1), p_notes, p_cost_cents)
    returning id into v_id;
  if p_down_from is not null then
    insert into public.downtime_events (org_id, machine_id, started_at, ended_at, reason_code, notes, source)
      values (p_org, p_machine, p_down_from, p_down_to, 'maintenance', p_notes, 'dashboard');
  end if;
  return v_id;
end $$;
revoke all on function public.record_service(uuid, uuid, uuid, timestamptz, numeric, text, integer, timestamptz, timestamptz) from public, anon;
grant execute on function public.record_service(uuid, uuid, uuid, timestamptz, numeric, text, integer, timestamptz, timestamptz) to authenticated;

-- ── Photo check (per org, off until the accuracy test passes on its photos) ───
alter table public.orgs add column photo_check boolean not null default false;
grant update (photo_check) on public.orgs to authenticated;

-- ── Photos ────────────────────────────────────────────────────────────────────
-- Private bucket; paths are {org_id}/{machine_id}/{reading_id}.jpg. Only the server route
-- (service role) uploads; members read their own org's photos through signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('usage-photos', 'usage-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy usage_photos_read on storage.objects for select to authenticated
  using (
    bucket_id = 'usage-photos'
    and (storage.foldername(name))[1] in (
      select m.org_id::text from public.org_members m where m.user_id = (select auth.uid())
    )
  );

-- ── QR reporter: the page now also takes readings ─────────────────────────────
create or replace function public.qr_machine(p_token text) returns jsonb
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
    ),
    'last_reading', (
      select jsonb_build_object('kind', r.kind, 'read_at', r.read_at, 'hour_meter', r.hour_meter)
      from public.usage_readings r
      where r.machine_id = m.id
      order by r.read_at desc, r.id desc
      limit 1
    )
  )
  from public.machines m
  join public.orgs o on o.id = m.org_id
  left join public.machine_categories cat on cat.id = m.category_id
  where m.qr_token = p_token;
$$;

-- A field report: p = {id, kind: "down" | "up" | "reading", at, reason?, notes?,
--                      reading_kind?, hour_meter?}.
-- `at` is the device's clock: an offline report may arrive hours later, and the row keeps the
-- reported time while received_at records the arrival. A downtime report older than what is
-- already recorded for the machine is answered "stale" and changes nothing; a reading is
-- always kept (it is data) and flagged if it doesn't fit.
-- Returns {ok: false, error} instead of raising, so failed attempts are kept for rate limiting.
create or replace function public.qr_report(p_token text, p_pin text, p_ip text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ip text := coalesce(nullif(trim(p_ip), ''), 'unknown');
  v_kind text := p ->> 'kind';
  v_reason text := p ->> 'reason';
  v_reading_kind public.reading_kind;
  v_hours numeric;
  v_id uuid;
  v_at timestamptz;
  v_adjusted boolean := false;
  v_reporter uuid;
  v_last_end timestamptz;
  v_result jsonb;
  m public.machines;
  ev public.downtime_events;
  rd public.usage_readings;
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
    if v_kind = 'reading' then
      v_reading_kind := (p ->> 'reading_kind')::public.reading_kind;
      v_hours := round((p ->> 'hour_meter')::numeric, 1);
    end if;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end;
  if v_id is null or v_at is null or v_kind is null or v_kind not in ('down', 'up', 'reading')
     or (v_kind = 'down' and (v_reason is null or v_reason not in ('repair', 'parts', 'customer_damage', 'weather', 'maintenance', 'other')))
     or (v_kind = 'reading' and (v_reading_kind is null or v_hours is null or v_hours < 0 or v_hours >= 1000000000)) then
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

  if v_kind = 'reading' then
    insert into public.usage_readings (org_id, machine_id, kind, read_at, hour_meter, recorded_by, source, notes)
      values (m.org_id, m.id, v_reading_kind, v_at, v_hours, v_reporter, 'qr', nullif(left(trim(p ->> 'notes'), 1000), ''))
      returning * into rd;
    v_result := jsonb_build_object(
      'result', 'recorded',
      'reading_id', rd.id,
      'reading_kind', rd.kind,
      'hour_meter', rd.hour_meter,
      'read_at', rd.read_at,
      'flags', to_jsonb(rd.flags)
    );
  else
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
      'event_id', ev.id,
      'started_at', ev.started_at,
      'ended_at', ev.ended_at,
      'reason_code', ev.reason_code
    );
  end if;

  v_result := v_result || jsonb_build_object(
    'ok', true,
    'adjusted', v_adjusted,
    'org_id', m.org_id,
    'photo_check', (select o.photo_check from public.orgs o where o.id = m.org_id)
  );
  insert into private.qr_reports (id, machine_id, user_id, result) values (v_id, m.id, v_reporter, v_result);
  return v_result;
end $$;

-- Attaches the photo the server route uploaded for an accepted "down" report or reading.
create or replace function public.qr_attach_photo(p_report uuid, p_path text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r private.qr_reports;
begin
  select * into r from private.qr_reports where id = p_report;
  if not found then
    return;
  end if;
  perform set_config('bitacora.actor', 'user:' || r.user_id, true);
  if r.result ->> 'result' = 'opened' then
    update public.downtime_events set photo_path = p_path
      where id = (r.result ->> 'event_id')::uuid and photo_path is null;
  elsif r.result ->> 'result' = 'recorded' then
    update public.usage_readings set photo_path = p_path
      where id = (r.result ->> 'reading_id')::uuid and photo_path is null;
  end if;
end $$;

-- Stores what the photo reader saw for a reading's photo. p_check: {hourMeter, confidence,
-- warningLights, fuelLevelPct, notes, verification: match|mismatch|unverified, model}.
-- A mismatch flags the reading for the owner; the typed value is never replaced.
create function public.qr_photo_check(p_report uuid, p_check jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r private.qr_reports;
  reading_id uuid;
begin
  select * into r from private.qr_reports where id = p_report;
  if not found or r.result ->> 'result' <> 'recorded' then
    return;
  end if;
  reading_id := (r.result ->> 'reading_id')::uuid;
  perform set_config('bitacora.actor', 'photo_reader', true);
  update public.usage_readings
    set photo_check = p_check,
        flags = case
          when p_check ->> 'verification' = 'mismatch' then
            (select coalesce(array_agg(distinct f order by f), '{}') from unnest(flags || '{photo_mismatch}'::text[]) f)
          else array_remove(flags, 'photo_mismatch')
        end
    where id = reading_id;
end $$;

revoke all on function public.qr_photo_check(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.qr_photo_check(uuid, jsonb) to service_role;
