-- Service ladder: every 250 h a service; at 500 h that service plus the 500 h items, likewise at
-- 1000 h and 4000 h, and after the 4000 h service the cycle starts over. A bigger service
-- includes the smaller ones whose interval divides it (the due math in packages/maintenance
-- resets their counters too), so the ladder is just schedules with those intervals. A machine
-- with a different ladder (another top level, or none) gets schedules of its own.

create or replace function private.seed_category_schedule() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.maintenance_schedules (org_id, category_id, name, interval_hours, due_soon_hours)
    select new.org_id, new.id, 'Servicio ' || h || ' h', h, 25 from unnest(array[250, 500, 1000, 4000]) as h;
  return new;
end $$;

-- Categories that still have only the standard 250 h service get the rest of the ladder.
insert into public.maintenance_schedules (org_id, category_id, name, interval_hours, due_soon_hours)
  select s.org_id, s.category_id, 'Servicio ' || h || ' h', h, 25
  from public.maintenance_schedules s
  cross join unnest(array[500, 1000, 4000]) as h
  where s.category_id is not null and s.interval_hours = 250
    and not exists (
      select 1 from public.maintenance_schedules o
      where o.category_id = s.category_id and o.id <> s.id
    );
