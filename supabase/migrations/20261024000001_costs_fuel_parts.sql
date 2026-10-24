-- Machine costs: every service and repair has a cost, repairs are recorded on their own, parts
-- are kept in a shared stock (ordered, received, used on a machine), fuel fills are logged per
-- machine, and income earned outside billing is entered by hand. The yearly expense-versus-income
-- report per machine is computed in the app (packages/maintenance) from these rows.

-- ── Services and repairs ──────────────────────────────────────────────────────
create type public.maintenance_kind as enum ('service', 'repair');

alter table public.maintenance_events
  add column kind public.maintenance_kind not null default 'service',
  -- A repair: the stop it fixed, if it was reported.
  add column downtime_event_id uuid,
  add constraint maintenance_events_downtime_fk
    foreign key (org_id, downtime_event_id) references public.downtime_events (org_id, id) on delete set null (downtime_event_id),
  -- Repairs don't reset a service schedule.
  add constraint maintenance_events_repair_no_schedule check (kind = 'service' or schedule_id is null),
  -- Labor and other costs, without parts (those come from part_usages). Required from now on;
  -- services recorded before this have no cost and are listed for the owner to fill in.
  add constraint maintenance_events_cost_required
    check (cost_cents is not null or created_at < timestamptz '2026-10-24 00:00:00+00');

create index maintenance_events_org_performed_idx on public.maintenance_events (org_id, performed_at);

-- ── Parts ─────────────────────────────────────────────────────────────────────
create table public.parts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  part_number text,
  unit text not null default 'pza' check (length(trim(unit)) > 0),
  -- Below this, the part shows in Atención.
  min_stock numeric(10, 2) not null default 0 check (min_stock >= 0),
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (org_id, id)
);
create unique index parts_org_name_idx on public.parts (org_id, lower(name), coalesce(lower(part_number), ''));

create type public.part_order_status as enum ('ordered', 'received', 'cancelled');

create table public.part_orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  supplier text,
  reference text,
  -- The machine the order is for, when it's for a repair.
  machine_id uuid,
  status public.part_order_status not null default 'ordered',
  ordered_at timestamptz not null default now(),
  expected_on date,
  received_at timestamptz,
  notes text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  check ((status = 'received') = (received_at is not null)),
  foreign key (org_id, machine_id) references public.machines (org_id, id) on delete set null (machine_id)
);
create index part_orders_org_status_idx on public.part_orders (org_id, status, ordered_at desc);

create table public.part_order_lines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  order_id uuid not null,
  part_id uuid not null,
  quantity numeric(10, 2) not null check (quantity > 0),
  unit_cost_cents integer not null check (unit_cost_cents >= 0),
  unique (org_id, id),
  foreign key (org_id, order_id) references public.part_orders (org_id, id) on delete cascade,
  foreign key (org_id, part_id) references public.parts (org_id, id)
);
create index part_order_lines_order_idx on public.part_order_lines (order_id);
create index part_order_lines_part_idx on public.part_order_lines (part_id);

-- A part taken out of stock for a machine, usually on a service or repair. unit_cost_cents is
-- the stock's average cost at the time, filled in by the trigger below.
create table public.part_usages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  part_id uuid not null,
  machine_id uuid not null,
  maintenance_event_id uuid,
  quantity numeric(10, 2) not null check (quantity > 0),
  unit_cost_cents integer not null check (unit_cost_cents >= 0),
  used_at timestamptz not null default now(),
  notes text,
  recorded_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, part_id) references public.parts (org_id, id),
  foreign key (org_id, machine_id) references public.machines (org_id, id),
  -- Deleting a service or repair puts its parts back in stock.
  foreign key (org_id, maintenance_event_id) references public.maintenance_events (org_id, id) on delete cascade
);
create index part_usages_machine_idx on public.part_usages (machine_id, used_at);
create index part_usages_part_idx on public.part_usages (part_id);
create index part_usages_event_idx on public.part_usages (maintenance_event_id);

-- On hand = received − used; average cost over everything received.
create view public.part_stock with (security_invoker = true) as
  select
    p.id as part_id,
    p.org_id,
    coalesce(r.qty, 0) - coalesce(u.qty, 0) as on_hand,
    coalesce(o.qty, 0) as on_order,
    case when coalesce(r.qty, 0) > 0 then round(r.value / r.qty)::integer end as avg_cost_cents
  from public.parts p
  left join (
    select l.part_id, sum(l.quantity) as qty, sum(l.quantity * l.unit_cost_cents) as value
    from public.part_order_lines l join public.part_orders po on po.id = l.order_id
    where po.status = 'received' group by l.part_id
  ) r on r.part_id = p.id
  left join (
    select l.part_id, sum(l.quantity) as qty
    from public.part_order_lines l join public.part_orders po on po.id = l.order_id
    where po.status = 'ordered' group by l.part_id
  ) o on o.part_id = p.id
  left join (select part_id, sum(quantity) as qty from public.part_usages group by part_id) u on u.part_id = p.id;
grant select on public.part_stock to authenticated;
revoke all on public.part_stock from anon;

-- Lets the API embed a part's stock (parts?select=…,part_stock(on_hand)): PostgREST can't infer
-- the link through the view's aggregates, so it's declared as a computed relationship.
create function public.part_stock(public.parts) returns setof public.part_stock rows 1
language sql stable set search_path = '' as $$
  select * from public.part_stock s where s.part_id = $1.id;
$$;

-- Using a part: it must be in stock, and it's priced at the stock's average cost. The part row
-- is locked so two usages can't both take the last unit.
create function private.before_part_usage() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_on_hand numeric;
  v_avg integer;
begin
  perform 1 from public.parts where id = new.part_id for update;
  select s.on_hand, s.avg_cost_cents into v_on_hand, v_avg from public.part_stock s where s.part_id = new.part_id;
  if tg_op = 'UPDATE' and old.part_id = new.part_id then
    v_on_hand := v_on_hand + old.quantity;
  end if;
  if coalesce(v_on_hand, 0) < new.quantity then
    raise exception 'not enough stock: % on hand', coalesce(v_on_hand, 0) using errcode = 'P0001', hint = 'parts_stock';
  end if;
  if tg_op = 'INSERT' or new.part_id <> old.part_id then
    new.unit_cost_cents := coalesce(v_avg, 0);
  end if;
  return new;
end $$;

create trigger before_write before insert or update of part_id, quantity, unit_cost_cents on public.part_usages
  for each row execute function private.before_part_usage();

-- A received or cancelled order is final: it can't go back to ordered, and a received order's
-- lines can't change. Un-receiving would make used stock disappear.
create function private.before_part_order_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status <> 'ordered' and new.status <> old.status then
    raise exception 'a received or cancelled order is final' using errcode = 'P0001', hint = 'order_final';
  end if;
  return new;
end $$;

create trigger before_update before update on public.part_orders
  for each row execute function private.before_part_order_update();

create function private.before_part_order_line() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1 from public.part_orders o
    where o.id in (new.order_id, old.order_id) and o.status = 'received'
  ) then
    raise exception 'a received order is final' using errcode = 'P0001', hint = 'order_final';
  end if;
  return coalesce(new, old);
end $$;

create trigger before_write before insert or update or delete on public.part_order_lines
  for each row execute function private.before_part_order_line();

-- Deleting a received order would take its parts out of stock: cancel it while pending instead.
create function private.before_part_order_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'received' then
    raise exception 'a received order cannot be deleted' using errcode = 'P0001', hint = 'order_final';
  end if;
  return old;
end $$;

create trigger before_delete before delete on public.part_orders
  for each row execute function private.before_part_order_delete();

-- ── Fuel ──────────────────────────────────────────────────────────────────────
-- One fill. Liters per hour come from consecutive fills with an hour meter (a full tank each
-- time). Operators log fills from the QR page without a price; the office adds the cost.
create table public.fuel_logs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  machine_id uuid not null,
  filled_at timestamptz not null,
  liters numeric(10, 2) not null check (liters > 0 and liters < 100000),
  cost_cents integer check (cost_cents is null or cost_cents >= 0),
  hour_meter numeric(10, 1) check (hour_meter is null or hour_meter >= 0),
  source public.downtime_source not null default 'dashboard',
  notes text,
  recorded_by uuid default auth.uid() references auth.users (id) on delete set null,
  received_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, machine_id) references public.machines (org_id, id)
);
create index fuel_logs_machine_idx on public.fuel_logs (machine_id, filled_at desc);
create index fuel_logs_org_idx on public.fuel_logs (org_id, filled_at);

-- ── Income outside billing ────────────────────────────────────────────────────
-- What a machine earned in a month that isn't in an issued bill (rentals before billing was
-- turned on, cash jobs). The report adds it to what the bills say.
create table public.machine_income (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  machine_id uuid not null,
  month date not null check (extract(day from month) = 1),
  amount_cents integer not null check (amount_cents >= 0),
  notes text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (org_id, machine_id, month),
  foreign key (org_id, machine_id) references public.machines (org_id, id) on delete cascade
);

-- ── RLS ───────────────────────────────────────────────────────────────────────
-- Any member orders, receives and uses parts and logs fuel; owners delete. Income is the
-- owner's only.
do $$
declare t text;
begin
  foreach t in array array['parts', 'part_orders', 'part_order_lines', 'part_usages', 'fuel_logs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (private.is_member(org_id))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (private.is_member(org_id))', t || '_insert', t);
    execute format(
      'create policy %I on public.%I for update to authenticated using (private.is_member(org_id)) with check (private.is_member(org_id))',
      t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (private.is_owner(org_id))', t || '_delete', t);
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function private.audit()', t);
  end loop;
end $$;

-- Order lines are part of the order: whoever can edit a pending order edits its lines.
drop policy part_order_lines_delete on public.part_order_lines;
create policy part_order_lines_delete on public.part_order_lines for delete to authenticated using (private.is_member(org_id));

alter table public.machine_income enable row level security;
create policy machine_income_select on public.machine_income for select to authenticated using (private.is_owner(org_id));
create policy machine_income_insert on public.machine_income for insert to authenticated with check (private.is_owner(org_id));
create policy machine_income_update on public.machine_income for update to authenticated
  using (private.is_owner(org_id)) with check (private.is_owner(org_id));
create policy machine_income_delete on public.machine_income for delete to authenticated using (private.is_owner(org_id));
create trigger audit after insert or update or delete on public.machine_income for each row execute function private.audit();

-- ── Recording a service or repair ─────────────────────────────────────────────
-- Replaces record_service: the service or repair, its parts and its downtime in one transaction.
-- p_parts = [{part_id, quantity}]. A service may also record the stop it caused (p_down_from/
-- p_down_to); a repair may name the stop it fixed (p_downtime) and close it when the repair ends.
drop function public.record_service(uuid, uuid, uuid, timestamptz, numeric, text, integer, timestamptz, timestamptz);

create function public.record_service(
  p_org uuid, p_machine uuid, p_schedule uuid, p_performed_at timestamptz, p_hour_meter numeric,
  p_notes text default null, p_cost_cents integer default null,
  p_down_from timestamptz default null, p_down_to timestamptz default null,
  p_kind public.maintenance_kind default 'service', p_downtime uuid default null,
  p_close_downtime boolean default false, p_parts jsonb default '[]'
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
  part jsonb;
begin
  if (p_down_from is null) <> (p_down_to is null) or p_down_to <= p_down_from then
    raise exception 'downtime needs a start before its end' using errcode = '23514';
  end if;
  if p_cost_cents is null then
    raise exception 'a service or repair needs its cost' using errcode = '23514', hint = 'cost_required';
  end if;
  if jsonb_typeof(p_parts) <> 'array' then
    raise exception 'parts must be a list' using errcode = '22023';
  end if;

  insert into public.maintenance_events (org_id, machine_id, kind, schedule_id, downtime_event_id, performed_at, hour_meter, notes, cost_cents)
    values (p_org, p_machine, p_kind, case when p_kind = 'service' then p_schedule end, p_downtime,
            p_performed_at, round(p_hour_meter, 1), p_notes, p_cost_cents)
    returning id into v_id;

  for part in select * from jsonb_array_elements(p_parts) loop
    insert into public.part_usages (org_id, part_id, machine_id, maintenance_event_id, quantity, unit_cost_cents, used_at)
      values (p_org, (part ->> 'part_id')::uuid, p_machine, v_id, (part ->> 'quantity')::numeric, 0, p_performed_at);
  end loop;

  if p_down_from is not null then
    insert into public.downtime_events (org_id, machine_id, started_at, ended_at, reason_code, notes, source)
      values (p_org, p_machine, p_down_from, p_down_to, 'maintenance', p_notes, 'dashboard');
  end if;
  if p_downtime is not null and p_close_downtime then
    update public.downtime_events set ended_at = p_performed_at
      where id = p_downtime and org_id = p_org and machine_id = p_machine and ended_at is null;
  end if;
  return v_id;
end $$;
revoke all on function public.record_service(uuid, uuid, uuid, timestamptz, numeric, text, integer, timestamptz, timestamptz,
  public.maintenance_kind, uuid, boolean, jsonb) from public, anon;
grant execute on function public.record_service(uuid, uuid, uuid, timestamptz, numeric, text, integer, timestamptz, timestamptz,
  public.maintenance_kind, uuid, boolean, jsonb) to authenticated;

-- Receives a pending order: its parts go into stock.
create function public.receive_part_order(p_order uuid, p_received_at timestamptz default now()) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if not exists (select 1 from public.part_order_lines where order_id = p_order) then
    raise exception 'an order needs at least one part' using errcode = 'P0001', hint = 'order_empty';
  end if;
  update public.part_orders set status = 'received', received_at = p_received_at
    where id = p_order and status = 'ordered';
  if not found then
    raise exception 'order not found or not pending' using errcode = 'P0002';
  end if;
end $$;
revoke all on function public.receive_part_order(uuid, timestamptz) from public, anon;
grant execute on function public.receive_part_order(uuid, timestamptz) to authenticated;

-- ── QR reporter: fuel fills ───────────────────────────────────────────────────
-- qr_report takes p = {id, kind: "fuel", at, liters, hour_meter?, notes?} as well. The rest of
-- the function is unchanged from 20261018000001_readings_maintenance.sql.
create or replace function public.qr_report(p_token text, p_pin text, p_ip text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ip text := coalesce(nullif(trim(p_ip), ''), 'unknown');
  v_kind text := p ->> 'kind';
  v_reason text := p ->> 'reason';
  v_reading_kind public.reading_kind;
  v_hours numeric;
  v_liters numeric;
  v_id uuid;
  v_at timestamptz;
  v_adjusted boolean := false;
  v_reporter uuid;
  v_last_end timestamptz;
  v_result jsonb;
  m public.machines;
  ev public.downtime_events;
  rd public.usage_readings;
  fl public.fuel_logs;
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
    elsif v_kind = 'fuel' then
      v_liters := round((p ->> 'liters')::numeric, 2);
      v_hours := round((p ->> 'hour_meter')::numeric, 1);
    end if;
  exception when others then
    return jsonb_build_object('ok', false, 'error', 'invalid');
  end;
  if v_id is null or v_at is null or v_kind is null or v_kind not in ('down', 'up', 'reading', 'fuel')
     or (v_kind = 'down' and (v_reason is null or v_reason not in ('repair', 'parts', 'customer_damage', 'weather', 'maintenance', 'other')))
     or (v_kind = 'reading' and (v_reading_kind is null or v_hours is null or v_hours < 0 or v_hours >= 1000000000))
     or (v_kind = 'fuel' and (v_liters is null or v_liters <= 0 or v_liters >= 100000
                              or (v_hours is not null and (v_hours < 0 or v_hours >= 1000000000)))) then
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
  elsif v_kind = 'fuel' then
    insert into public.fuel_logs (org_id, machine_id, filled_at, liters, hour_meter, source, notes, recorded_by)
      values (m.org_id, m.id, v_at, v_liters, v_hours, 'qr', nullif(left(trim(p ->> 'notes'), 1000), ''), v_reporter)
      returning * into fl;
    v_result := jsonb_build_object(
      'result', 'fueled',
      'fuel_id', fl.id,
      'liters', fl.liters,
      'hour_meter', fl.hour_meter,
      'filled_at', fl.filled_at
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
