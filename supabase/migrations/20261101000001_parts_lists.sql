-- Parts lists per service level, and cross-references between part numbers.
--
-- A service level (a maintenance schedule: 250 h, 500 h…) lists the parts it changes, like the
-- mechanic's "Gama de mantenimiento" sheets. Recording a service fills its parts from the list of
-- that level and of every level it includes (packages/maintenance, serviceParts).
--
-- A part keeps its main number in parts.part_number; the same part from other makers (the OEM's
-- number, Donaldson, Fleetguard…) goes in part_cross_refs, so it can be found and ordered by any.

-- ── Cross-references ──────────────────────────────────────────────────────────
create table public.part_cross_refs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  part_id uuid not null,
  brand text not null check (length(trim(brand)) between 1 and 40),
  number text not null check (length(trim(number)) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, part_id) references public.parts (org_id, id) on delete cascade
);
create unique index part_cross_refs_unique_idx on public.part_cross_refs (part_id, lower(trim(brand)), upper(replace(number, ' ', '')));
create index part_cross_refs_number_idx on public.part_cross_refs (org_id, upper(replace(number, ' ', '')));

-- ── Parts of a service level ──────────────────────────────────────────────────
create table public.schedule_parts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  schedule_id uuid not null,
  part_id uuid not null,
  quantity numeric(10, 2) not null check (quantity > 0 and quantity <= 100000),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  unique (schedule_id, part_id),
  foreign key (org_id, schedule_id) references public.maintenance_schedules (org_id, id) on delete cascade,
  foreign key (org_id, part_id) references public.parts (org_id, id)
);
create index schedule_parts_schedule_idx on public.schedule_parts (schedule_id);
create index schedule_parts_part_idx on public.schedule_parts (part_id);

-- ── RLS ───────────────────────────────────────────────────────────────────────
-- Cross-references are part details: any member adds and removes them, like the part itself.
alter table public.part_cross_refs enable row level security;
create policy part_cross_refs_select on public.part_cross_refs for select to authenticated using (private.is_member(org_id));
create policy part_cross_refs_insert on public.part_cross_refs for insert to authenticated with check (private.is_member(org_id));
create policy part_cross_refs_update on public.part_cross_refs for update to authenticated
  using (private.is_member(org_id)) with check (private.is_member(org_id));
create policy part_cross_refs_delete on public.part_cross_refs for delete to authenticated using (private.is_member(org_id));

-- A level's list is part of the schedule: the owner's call, like the schedule.
alter table public.schedule_parts enable row level security;
create policy schedule_parts_select on public.schedule_parts for select to authenticated using (private.is_member(org_id));
create policy schedule_parts_insert on public.schedule_parts for insert to authenticated with check (private.is_owner(org_id));
create policy schedule_parts_update on public.schedule_parts for update to authenticated
  using (private.is_owner(org_id)) with check (private.is_owner(org_id));
create policy schedule_parts_delete on public.schedule_parts for delete to authenticated using (private.is_owner(org_id));

create trigger audit after insert or update or delete on public.part_cross_refs for each row execute function private.audit();
create trigger audit after insert or update or delete on public.schedule_parts for each row execute function private.audit();
