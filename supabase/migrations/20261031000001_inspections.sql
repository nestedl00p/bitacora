-- Inspection report: what the mechanic writes after a service or repair (the "Reporte técnico").
-- A checklist by system, each item rated good / needs attention / failed / not applicable, and
-- the machine's condition when it's handed back: operational, operational with restrictions, or
-- down. The condition says whether the machine can work; it doesn't depend on the findings, so a
-- machine with open findings can still be operational.
--
-- A finding is an item rated "attention" or "failed". It stays open until someone resolves it by
-- hand or a later inspection of the same machine rates that item again.

create type public.machine_condition as enum ('operational', 'restricted', 'down');
create type public.inspection_rating as enum ('good', 'attention', 'failed', 'na');

-- Null on services recorded before inspections; the form asks for it from now on.
alter table public.maintenance_events add column condition public.machine_condition;

create table public.inspection_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  maintenance_event_id uuid not null,
  machine_id uuid not null,
  -- A key of the checklist in packages/maintenance (labels live in the app's messages).
  item text not null check (item ~ '^[a-z_]{1,40}$'),
  rating public.inspection_rating not null,
  note text check (note is null or length(note) <= 1000),
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null,
  -- The later service or repair that rated the item again, when that's what closed it.
  resolved_by_event uuid,
  resolution_note text check (resolution_note is null or length(resolution_note) <= 1000),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (maintenance_event_id, item),
  -- A finding says what's wrong.
  constraint inspection_items_finding_note check (rating in ('good', 'na') or length(trim(coalesce(note, ''))) > 0),
  -- Only findings are resolved.
  constraint inspection_items_resolve_findings check (rating in ('attention', 'failed') or (resolved_at is null and resolved_by_event is null)),
  constraint inspection_items_event_fk
    foreign key (org_id, maintenance_event_id) references public.maintenance_events (org_id, id) on delete cascade,
  constraint inspection_items_machine_fk
    foreign key (org_id, machine_id) references public.machines (org_id, id),
  constraint inspection_items_resolved_by_event_fk
    foreign key (org_id, resolved_by_event) references public.maintenance_events (org_id, id)
);
create index inspection_items_event_idx on public.inspection_items (maintenance_event_id);
create index inspection_items_machine_item_idx on public.inspection_items (machine_id, item);
create index inspection_items_open_idx on public.inspection_items (org_id)
  where resolved_at is null and rating in ('attention', 'failed');

-- The checklist stays as recorded: only the resolution changes afterwards. Whoever resolves a
-- finding by hand is recorded, whatever the client sends.
create function private.inspection_item_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.org_id, new.maintenance_event_id, new.machine_id, new.item, new.rating, new.note, new.created_at)
     is distinct from (old.org_id, old.maintenance_event_id, old.machine_id, old.item, old.rating, old.note, old.created_at) then
    raise exception 'an inspection stays as recorded; only its findings are resolved' using errcode = 'P0001', hint = 'immutable';
  end if;
  new.resolved_by := case
    when new.resolved_at is not distinct from old.resolved_at then old.resolved_by
    when new.resolved_at is not null and new.resolved_by_event is null then auth.uid()
  end;
  return new;
end $$;

create trigger before_update before update on public.inspection_items
  for each row execute function private.inspection_item_update();

-- Deleting a service or repair reopens the findings its inspection had closed.
create function private.reopen_inspection_findings() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.inspection_items
    set resolved_at = null, resolved_by_event = null
    where org_id = old.org_id and resolved_by_event = old.id;
  return old;
end $$;

create trigger reopen_findings before delete on public.maintenance_events
  for each row execute function private.reopen_inspection_findings();

-- RLS: any member records and resolves; owners delete (with the service or repair).
alter table public.inspection_items enable row level security;
create policy inspection_items_select on public.inspection_items for select to authenticated using (private.is_member(org_id));
create policy inspection_items_insert on public.inspection_items for insert to authenticated with check (private.is_member(org_id));
create policy inspection_items_update on public.inspection_items for update to authenticated
  using (private.is_member(org_id)) with check (private.is_member(org_id));
create policy inspection_items_delete on public.inspection_items for delete to authenticated using (private.is_owner(org_id));

create trigger audit after insert or update or delete on public.inspection_items for each row execute function private.audit();

-- ── record_service: now with the inspection ───────────────────────────────────
-- p_inspection = [{item, rating, note?}]. Rating an item closes that machine's open findings for
-- it from earlier services or repairs (not later ones, when this one is entered late).
drop function public.record_service(uuid, uuid, uuid, timestamptz, numeric, text, integer, timestamptz, timestamptz,
  public.maintenance_kind, uuid, boolean, jsonb);

create function public.record_service(
  p_org uuid, p_machine uuid, p_schedule uuid, p_performed_at timestamptz, p_hour_meter numeric,
  p_notes text default null, p_cost_cents integer default null,
  p_down_from timestamptz default null, p_down_to timestamptz default null,
  p_kind public.maintenance_kind default 'service', p_downtime uuid default null,
  p_close_downtime boolean default false, p_parts jsonb default '[]',
  p_condition public.machine_condition default null, p_inspection jsonb default '[]'
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
  part jsonb;
  insp jsonb;
begin
  if (p_down_from is null) <> (p_down_to is null) or p_down_to <= p_down_from then
    raise exception 'downtime needs a start before its end' using errcode = '23514';
  end if;
  if p_cost_cents is null then
    raise exception 'a service or repair needs its cost' using errcode = '23514', hint = 'cost_required';
  end if;
  if jsonb_typeof(p_parts) <> 'array' or jsonb_typeof(p_inspection) <> 'array' then
    raise exception 'parts and inspection must be lists' using errcode = '22023';
  end if;

  insert into public.maintenance_events (org_id, machine_id, kind, schedule_id, downtime_event_id, performed_at, hour_meter, notes, cost_cents, condition)
    values (p_org, p_machine, p_kind, case when p_kind = 'service' then p_schedule end, p_downtime,
            p_performed_at, round(p_hour_meter, 1), p_notes, p_cost_cents, p_condition)
    returning id into v_id;

  for part in select * from jsonb_array_elements(p_parts) loop
    insert into public.part_usages (org_id, part_id, machine_id, maintenance_event_id, quantity, unit_cost_cents, used_at)
      values (p_org, (part ->> 'part_id')::uuid, p_machine, v_id, (part ->> 'quantity')::numeric, 0, p_performed_at);
  end loop;

  for insp in select * from jsonb_array_elements(p_inspection) loop
    update public.inspection_items i
      set resolved_at = p_performed_at, resolved_by_event = v_id
      from public.maintenance_events e
      where e.id = i.maintenance_event_id
        and i.org_id = p_org and i.machine_id = p_machine and i.item = insp ->> 'item'
        and i.rating in ('attention', 'failed') and i.resolved_at is null
        and e.performed_at < p_performed_at;
    insert into public.inspection_items (org_id, maintenance_event_id, machine_id, item, rating, note)
      values (p_org, v_id, p_machine, insp ->> 'item', (insp ->> 'rating')::public.inspection_rating, nullif(trim(insp ->> 'note'), ''));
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
  public.maintenance_kind, uuid, boolean, jsonb, public.machine_condition, jsonb) from public, anon;
grant execute on function public.record_service(uuid, uuid, uuid, timestamptz, numeric, text, integer, timestamptz, timestamptz,
  public.maintenance_kind, uuid, boolean, jsonb, public.machine_condition, jsonb) to authenticated;
