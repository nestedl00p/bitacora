-- The unit an org measures fuel in. Fills are always stored in liters (fuel_logs.liters); forms
-- take the org's unit and convert, and everything that shows fuel uses it. Liters by default;
-- yards in El Salvador buy diesel by the US gallon.

alter table public.orgs add column fuel_unit text not null default 'l' check (fuel_unit in ('l', 'gal'));
grant update (fuel_unit) on public.orgs to authenticated;

-- ── QR reporter: the page takes fills in the org's unit ───────────────────────
create or replace function public.qr_machine(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', m.name,
    'serial', m.serial,
    'category', cat.name,
    'status', m.status,
    'org', o.name,
    'timezone', o.timezone,
    'fuel_unit', o.fuel_unit,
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
