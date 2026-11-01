-- Local development seed. Two orgs so isolation can be tested: every table gets rows in both.
-- Test logins (local only):
--   owner@demo.test / staff@demo.test  → Alquileres Demo (Flota, every agent)
--   owner@otra.test                    → Otra Empresa (Básico)
-- Password for all three: demo-password-123
-- QR reporter PINs (Alquileres Demo): Carlos 1470, Miguel 2580

-- ── Users ─────────────────────────────────────────────────────────────────────
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
  extensions.crypt('demo-password-123', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', jsonb_build_object('name', u.name), now(), now(),
  '', '', '', ''
from (values
  ('a0000000-0000-4000-a000-000000000001'::uuid, 'owner@demo.test', 'Carlos (dueño)'),
  ('a0000000-0000-4000-a000-000000000002'::uuid, 'staff@demo.test', 'Miguel (taller)'),
  ('b0000000-0000-4000-a000-000000000001'::uuid, 'owner@otra.test', 'Ana (dueña)')
) as u(id, email, name);

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email), 'email', now(), now(), now()
from auth.users u where u.email like '%.test';

-- ── Orgs and members ──────────────────────────────────────────────────────────
insert into public.orgs (id, name, plan_id) values
  ('a1000000-0000-4000-a000-000000000001', 'Alquileres Demo', 'flota'),
  ('b1000000-0000-4000-a000-000000000001', 'Otra Empresa', 'basico');

insert into public.org_members (org_id, user_id, role, display_name) values
  ('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000001', 'owner', 'Carlos'),
  ('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', 'staff', 'Miguel'),
  ('b1000000-0000-4000-a000-000000000001', 'b0000000-0000-4000-a000-000000000001', 'owner', 'Ana');

-- QR reporter PINs (hashes live in private.member_pins).
insert into private.member_pins (org_id, user_id, pin_hash) values
  ('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000001', extensions.crypt('1470', extensions.gen_salt('bf', 8))),
  ('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', extensions.crypt('2580', extensions.gen_salt('bf', 8)));
update public.org_members set pin_set_at = now()
where org_id = 'a1000000-0000-4000-a000-000000000001';

select private.seed_sv_holidays('a1000000-0000-4000-a000-000000000001');
select private.seed_sv_holidays('b1000000-0000-4000-a000-000000000001');

-- ── Billing policies (configs match @bitacora/billing presets; validated by packages/db tests) ──
insert into public.billing_policies (id, org_id, name, is_preset, preset_id) values
  ('a2000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'Mejor tarifa', true, 'mejor_tarifa'),
  ('a2000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'Por día', true, 'por_dia'),
  ('b2000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'Por día', true, 'por_dia');

insert into public.billing_policy_versions (id, org_id, policy_id, version, config) values
  ('a3000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'a2000000-0000-4000-a000-000000000001', 1,
   '{"schemaVersion":1,"name":"Mejor tarifa","rates":{"day":15000,"week":75000,"month":240000},"cascade":true}'),
  ('a3000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'a2000000-0000-4000-a000-000000000002', 1,
   '{"schemaVersion":1,"name":"Por día","rates":{"day":15000},"cascade":false,"rounding":"half_day_up"}'),
  ('b3000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'b2000000-0000-4000-a000-000000000001', 1,
   '{"schemaVersion":1,"name":"Por día","rates":{"day":12000},"cascade":false,"rounding":"half_day_up"}');

update public.billing_policies set current_version_id = v.id
from public.billing_policy_versions v where v.policy_id = billing_policies.id and v.version = 1;

update public.orgs set default_policy_id = 'a2000000-0000-4000-a000-000000000001' where id = 'a1000000-0000-4000-a000-000000000001';
update public.orgs set default_policy_id = 'b2000000-0000-4000-a000-000000000001' where id = 'b1000000-0000-4000-a000-000000000001';

-- ── Fleet ─────────────────────────────────────────────────────────────────────
insert into public.machine_categories (id, org_id, name, default_policy_id) values
  ('a4000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'Excavadoras', null),
  ('a4000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'Miniexcavadoras', 'a2000000-0000-4000-a000-000000000002'),
  ('b4000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'Excavadoras', null);

insert into public.machines (id, org_id, category_id, name, serial, status) values
  ('a5000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'a4000000-0000-4000-a000-000000000001', 'Excavadora 3', 'CAT320-0003', 'rented'),
  ('a5000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'a4000000-0000-4000-a000-000000000001', 'Excavadora 4', 'CAT320-0004', 'available'),
  ('a5000000-0000-4000-a000-000000000003', 'a1000000-0000-4000-a000-000000000001', 'a4000000-0000-4000-a000-000000000002', 'Excavadora 2', 'CAT305-0002', 'rented'),
  ('a5000000-0000-4000-a000-000000000004', 'a1000000-0000-4000-a000-000000000001', 'a4000000-0000-4000-a000-000000000001', 'Excavadora 1', 'CAT320-0001', 'down'),
  ('b5000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'b4000000-0000-4000-a000-000000000001', 'Excavadora A', 'PC200-0001', 'rented');

-- ── Customers and contracts ───────────────────────────────────────────────────
insert into public.customers (id, org_id, name, tax_id, phone_whatsapp, email) values
  ('a6000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'Constructora El Roble', '0614-010190-101-1', '+50370000001', 'compras@elroble.test'),
  ('a6000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'Ing. Martínez', null, '+50370000002', null),
  ('b6000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'Urbanizadora Sur', null, '+50370000099', null);

insert into public.contracts (id, org_id, customer_id, start_at, end_at, status, policy_version_id, policy_snapshot) values
  ('a7000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'a6000000-0000-4000-a000-000000000001',
   '2026-10-05 08:00-06', null, 'active', 'a3000000-0000-4000-a000-000000000001',
   (select config from public.billing_policy_versions where id = 'a3000000-0000-4000-a000-000000000001')),
  ('a7000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'a6000000-0000-4000-a000-000000000002',
   '2026-10-12 07:00-06', '2026-10-24 17:00-06', 'active', 'a3000000-0000-4000-a000-000000000002',
   (select config from public.billing_policy_versions where id = 'a3000000-0000-4000-a000-000000000002')),
  ('b7000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'b6000000-0000-4000-a000-000000000001',
   '2026-10-01 08:00-06', null, 'active', 'b3000000-0000-4000-a000-000000000001',
   (select config from public.billing_policy_versions where id = 'b3000000-0000-4000-a000-000000000001'));

-- El Roble is billed weekly; everyone else follows the org's default (monthly, 7 days to pay).
update public.contracts set billing_cadence = 'weekly' where id = 'a7000000-0000-4000-a000-000000000001';

insert into public.contract_machines (org_id, contract_id, machine_id, slot, on_rent_at, off_rent_at) values
  ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'excavadora', '2026-10-05 08:00-06', null),
  ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000002', 'a5000000-0000-4000-a000-000000000003', null, '2026-10-12 07:00-06', '2026-10-24 17:00-06'),
  ('b1000000-0000-4000-a000-000000000001', 'b7000000-0000-4000-a000-000000000001', 'b5000000-0000-4000-a000-000000000001', null, '2026-10-01 08:00-06', null);

-- ── Downtime, usage, extras ───────────────────────────────────────────────────
insert into public.downtime_events (org_id, machine_id, contract_id, started_at, ended_at, reason_code, reported_by, source, customer_status, notes) values
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001',
   '2026-10-12 09:30-06', '2026-10-14 16:00-06', 'repair', 'a0000000-0000-4000-a000-000000000002', 'qr', 'confirmed', 'Fuga hidráulica'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000004', null,
   '2026-10-13 07:00-06', null, 'parts', 'a0000000-0000-4000-a000-000000000002', 'dashboard', 'pending', 'Esperando bomba de agua'),
  ('b1000000-0000-4000-a000-000000000001', 'b5000000-0000-4000-a000-000000000001', 'b7000000-0000-4000-a000-000000000001',
   '2026-10-08 10:00-06', '2026-10-08 18:00-06', 'repair', null, 'dashboard', 'confirmed', null);

insert into public.usage_readings (org_id, machine_id, contract_id, kind, read_at, hour_meter, source) values
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 'shift_start', '2026-10-05 08:00-06', 4210.0, 'dashboard'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 'shift_end', '2026-10-05 17:00-06', 4218.0, 'qr'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 'shift_start', '2026-10-14 07:00-06', 4254.0, 'qr'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 'shift_end', '2026-10-14 17:00-06', 4262.5, 'qr'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000002', null, 'manual', '2026-10-10 08:00-06', 2100.0, 'dashboard'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000002', null, 'manual', '2026-10-10 09:00-06', 2095.0, 'dashboard'),
  ('b1000000-0000-4000-a000-000000000001', 'b5000000-0000-4000-a000-000000000001', 'b7000000-0000-4000-a000-000000000001', 'shift_start', '2026-10-01 08:00-06', 900.0, 'dashboard');

insert into public.maintenance_events (id, org_id, machine_id, kind, schedule_id, performed_at, hour_meter, notes, cost_cents, recorded_by) values
  ('ae000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'service',
    (select id from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001' and interval_hours = 250),
    '2026-09-01 09:00-06', 4020.0, 'Servicio 250 h en patio', 4500, 'a0000000-0000-4000-a000-000000000002'),
  ('be000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'b5000000-0000-4000-a000-000000000001', 'service',
    (select id from public.maintenance_schedules where category_id = 'b4000000-0000-4000-a000-000000000001' and interval_hours = 250),
    '2026-08-15 09:00-06', 700.0, 'Servicio 250 h', 3000, 'b0000000-0000-4000-a000-000000000001');

-- Their inspection reports: Excavadora 3 went back to work with a finding still open.
update public.maintenance_events set condition = 'operational'
  where id in ('ae000000-0000-4000-a000-000000000001', 'be000000-0000-4000-a000-000000000001');
insert into public.inspection_items (org_id, maintenance_event_id, machine_id, item, rating, note) values
  ('a1000000-0000-4000-a000-000000000001', 'ae000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'engine_oil', 'good', null),
  ('a1000000-0000-4000-a000-000000000001', 'ae000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'tires', 'na', null),
  ('a1000000-0000-4000-a000-000000000001', 'ae000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'bucket', 'attention', 'Juego en el pin principal del cucharón'),
  ('b1000000-0000-4000-a000-000000000001', 'be000000-0000-4000-a000-000000000001', 'b5000000-0000-4000-a000-000000000001', 'engine_oil', 'good', null);

-- ── Parts, fuel and income (machine costs) ────────────────────────────────────
insert into public.parts (id, org_id, name, part_number, unit, min_stock) values
  ('ad000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'Filtro de aceite', '1R-1808', 'pza', 2),
  ('ad000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'Aceite 15W-40', null, 'galón', 4),
  ('ad000000-0000-4000-a000-000000000003', 'a1000000-0000-4000-a000-000000000001', 'Manguera hidráulica 1/2"', 'HH-12', 'pza', 1),
  ('ad000000-0000-4000-a000-000000000004', 'a1000000-0000-4000-a000-000000000001', 'Bomba de agua', '2W-8001', 'pza', 0),
  ('bd000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'Filtro de aceite', null, 'pza', 1);

-- The same filter from other makers, and what the 250 h service changes.
insert into public.part_cross_refs (org_id, part_id, brand, number) values
  ('a1000000-0000-4000-a000-000000000001', 'ad000000-0000-4000-a000-000000000001', 'Donaldson', 'P551808'),
  ('a1000000-0000-4000-a000-000000000001', 'ad000000-0000-4000-a000-000000000001', 'Fleetguard', 'LF9080'),
  ('b1000000-0000-4000-a000-000000000001', 'bd000000-0000-4000-a000-000000000001', 'Donaldson', 'P550162');
insert into public.schedule_parts (org_id, schedule_id, part_id, quantity) values
  ('a1000000-0000-4000-a000-000000000001',
    (select id from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001' and interval_hours = 250),
    'ad000000-0000-4000-a000-000000000001', 1),
  ('a1000000-0000-4000-a000-000000000001',
    (select id from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001' and interval_hours = 250),
    'ad000000-0000-4000-a000-000000000002', 4),
  ('b1000000-0000-4000-a000-000000000001',
    (select id from public.maintenance_schedules where category_id = 'b4000000-0000-4000-a000-000000000001' and interval_hours = 250),
    'bd000000-0000-4000-a000-000000000001', 1);

insert into public.part_orders (id, org_id, supplier, reference, machine_id, status, ordered_at, expected_on, received_at, notes) values
  ('af000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'Repuestos del Norte', 'F-2291', null,
   'ordered', '2026-08-20 10:00-06', null, null, null),
  ('af000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'Hidráulica Centro', 'F-310', 'a5000000-0000-4000-a000-000000000001',
   'ordered', '2026-10-12 11:00-06', null, null, 'Para la fuga de la Excavadora 3'),
  ('af000000-0000-4000-a000-000000000003', 'a1000000-0000-4000-a000-000000000001', 'Repuestos del Norte', null, 'a5000000-0000-4000-a000-000000000004',
   'ordered', '2026-10-13 09:00-06', '2026-10-20', null, 'Bomba de agua para la Excavadora 1'),
  ('bf000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', null, null, null,
   'ordered', '2026-08-01 10:00-06', null, null, null);

insert into public.part_order_lines (org_id, order_id, part_id, quantity, unit_cost_cents) values
  ('a1000000-0000-4000-a000-000000000001', 'af000000-0000-4000-a000-000000000001', 'ad000000-0000-4000-a000-000000000001', 4, 1250),
  ('a1000000-0000-4000-a000-000000000001', 'af000000-0000-4000-a000-000000000001', 'ad000000-0000-4000-a000-000000000002', 10, 2400),
  ('a1000000-0000-4000-a000-000000000001', 'af000000-0000-4000-a000-000000000002', 'ad000000-0000-4000-a000-000000000003', 2, 6800),
  ('a1000000-0000-4000-a000-000000000001', 'af000000-0000-4000-a000-000000000003', 'ad000000-0000-4000-a000-000000000004', 1, 18500),
  ('b1000000-0000-4000-a000-000000000001', 'bf000000-0000-4000-a000-000000000001', 'bd000000-0000-4000-a000-000000000001', 2, 1100);

-- Received after the lines are in (a received order's lines can't change).
update public.part_orders set status = 'received', received_at = '2026-08-25 15:00-06' where id = 'af000000-0000-4000-a000-000000000001';
update public.part_orders set status = 'received', received_at = '2026-10-13 10:00-06' where id = 'af000000-0000-4000-a000-000000000002';
update public.part_orders set status = 'received', received_at = '2026-08-03 10:00-06' where id = 'bf000000-0000-4000-a000-000000000001';

-- The hydraulic leak on Excavadora 3, fixed with a hose from stock.
insert into public.maintenance_events (id, org_id, machine_id, kind, downtime_event_id, performed_at, hour_meter, notes, cost_cents, recorded_by) values
  ('ae000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'repair',
   (select id from public.downtime_events where machine_id = 'a5000000-0000-4000-a000-000000000001' and reason_code = 'repair' limit 1),
   '2026-10-14 16:00-06', 4254.0, 'Cambio de manguera hidráulica', 6000, 'a0000000-0000-4000-a000-000000000002');

insert into public.part_usages (org_id, part_id, machine_id, maintenance_event_id, quantity, unit_cost_cents, used_at) values
  ('a1000000-0000-4000-a000-000000000001', 'ad000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'ae000000-0000-4000-a000-000000000001', 1, 0, '2026-09-01 09:00-06'),
  ('a1000000-0000-4000-a000-000000000001', 'ad000000-0000-4000-a000-000000000002', 'a5000000-0000-4000-a000-000000000001', 'ae000000-0000-4000-a000-000000000001', 4, 0, '2026-09-01 09:00-06'),
  ('a1000000-0000-4000-a000-000000000001', 'ad000000-0000-4000-a000-000000000003', 'a5000000-0000-4000-a000-000000000001', 'ae000000-0000-4000-a000-000000000002', 1, 0, '2026-10-14 16:00-06'),
  ('b1000000-0000-4000-a000-000000000001', 'bd000000-0000-4000-a000-000000000001', 'b5000000-0000-4000-a000-000000000001', 'be000000-0000-4000-a000-000000000001', 1, 0, '2026-08-15 09:00-06');

insert into public.fuel_logs (org_id, machine_id, filled_at, liters, cost_cents, hour_meter, source, recorded_by) values
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', '2026-10-05 07:30-06', 120, 13200, 4209.5, 'dashboard', 'a0000000-0000-4000-a000-000000000002'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', '2026-10-09 07:30-06', 95, 10450, 4232.0, 'qr', 'a0000000-0000-4000-a000-000000000002'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', '2026-10-14 06:45-06', 88, null, 4254.0, 'qr', 'a0000000-0000-4000-a000-000000000002'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000002', '2026-10-10 07:00-06', 60, 6600, 2095.0, 'dashboard', 'a0000000-0000-4000-a000-000000000001'),
  ('b1000000-0000-4000-a000-000000000001', 'b5000000-0000-4000-a000-000000000001', '2026-10-01 07:30-06', 70, 7700, 900.0, 'dashboard', 'b0000000-0000-4000-a000-000000000001');

insert into public.machine_income (org_id, machine_id, month, amount_cents, notes) values
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', '2026-08-01', 240000, 'Alquiler antes de usar Bitácora'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', '2026-09-01', 265000, 'Alquiler antes de usar Bitácora'),
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000002', '2026-09-01', 180000, null),
  ('b1000000-0000-4000-a000-000000000001', 'b5000000-0000-4000-a000-000000000001', '2026-09-01', 150000, null);

insert into public.extras (org_id, contract_id, machine_id, kind, code, label, unit, quantity, unit_price_cents, charged_at) values
  ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', null, 'delivery', 'delivery', 'Entrega en obra', 'flat', 1, 6000, '2026-10-05 08:00-06'),
  ('b1000000-0000-4000-a000-000000000001', 'b7000000-0000-4000-a000-000000000001', null, 'delivery', 'delivery', 'Entrega', 'flat', 1, 5000, '2026-10-01 08:00-06');

-- ── Billing runs and payments ─────────────────────────────────────────────────
-- Engine input and result exactly as the app stores them (generated with @bitacora/billing from
-- the rows above). Runs start as drafts so adjustments can be added, then N.º 1 is issued.
insert into public.billing_runs (id, org_id, contract_id, period_start, period_end, engine_version, total_cents, input, result) values
  ('a8000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001',
   '2026-10-05T06:00:00.000Z', '2026-10-12T06:00:00.000Z', '1.0.0', 91530,
   '{"contractId":"a7000000-0000-4000-a000-000000000001","policy":{"name":"Mejor tarifa","rates":{"day":15000,"week":75000,"month":240000},"cascade":true,"schemaVersion":1},"machines":[{"machineId":"a5000000-0000-4000-a000-000000000001","name":"Excavadora 3","slot":"excavadora","onRentAt":"2026-10-05T14:00:00+00:00","offRentAt":null}],"downtime":[{"id":"74a6c7af-352e-4999-a47e-adca00d4a850","machineId":"a5000000-0000-4000-a000-000000000001","startedAt":"2026-10-12T15:30:00+00:00","endedAt":"2026-10-14T22:00:00+00:00","reasonCode":"repair","customerStatus":"confirmed"}],"readings":[{"machineId":"a5000000-0000-4000-a000-000000000001","readAt":"2026-10-05T14:00:00+00:00","hourMeter":4210,"kind":"shift_start"},{"machineId":"a5000000-0000-4000-a000-000000000001","readAt":"2026-10-05T23:00:00+00:00","hourMeter":4218,"kind":"shift_end"},{"machineId":"a5000000-0000-4000-a000-000000000001","readAt":"2026-10-14T13:00:00+00:00","hourMeter":4254,"kind":"shift_start"},{"machineId":"a5000000-0000-4000-a000-000000000001","readAt":"2026-10-14T23:00:00+00:00","hourMeter":4262.5,"kind":"shift_end"}],"extras":[{"id":"c6512b8a-3b5f-4ee7-958c-eea06461734a","code":"delivery","label":"Entrega en obra","unit":"flat","quantity":1,"unitPriceCents":6000,"at":"2026-10-05T14:00:00+00:00"}],"adjustments":[],"period":{"start":"2026-10-05T06:00:00.000Z","end":"2026-10-12T06:00:00.000Z"},"timezone":"America/El_Salvador","holidays":["2026-01-01","2026-04-02","2026-04-03","2026-04-04","2026-05-01","2026-05-10","2026-06-17","2026-08-06","2026-09-15","2026-11-02","2026-12-25","2027-01-01","2027-03-25","2027-03-26","2027-03-27","2027-05-01","2027-05-10","2027-06-17","2027-08-06","2027-09-15","2027-11-02","2027-12-25"]}',
   '{"contractId":"a7000000-0000-4000-a000-000000000001","period":{"start":"2026-10-05T06:00:00.000Z","end":"2026-10-12T06:00:00.000Z"},"lines":[{"code":"rental","machineId":"a5000000-0000-4000-a000-000000000001","quantity":1,"unit":"week","unitPriceCents":75000,"amountCents":75000,"explanation_es":"Alquiler Excavadora 3 (5–10 oct): 1 semana × $750.00/semana","explanation_en":"Rental Excavadora 3 (Oct 5–10): 1 week × $750.00/week"},{"code":"extra","machineId":null,"quantity":1,"unit":"flat","unitPriceCents":6000,"amountCents":6000,"explanation_es":"Entrega en obra: $60.00","explanation_en":"Entrega en obra: $60.00"}],"subtotalCents":81000,"taxCents":10530,"totalCents":91530,"taxRatePct":13,"pricesIncludeTax":false,"warnings":[],"engineVersion":"1.0.0"}'),
  ('a8000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000002',
   '2026-10-12T06:00:00.000Z', '2026-10-25T06:00:00.000Z', '1.0.0', 189275,
   '{"contractId":"a7000000-0000-4000-a000-000000000002","policy":{"name":"Por día","rates":{"day":15000},"cascade":false,"rounding":"half_day_up","schemaVersion":1},"machines":[{"machineId":"a5000000-0000-4000-a000-000000000003","name":"Excavadora 2","onRentAt":"2026-10-12T13:00:00+00:00","offRentAt":"2026-10-24T23:00:00+00:00"}],"downtime":[],"readings":[],"extras":[],"adjustments":[{"id":"a9000000-0000-4000-a000-000000000001","amountCents":-5000,"reason":"Cortesía por retraso en la entrega"}],"period":{"start":"2026-10-12T06:00:00.000Z","end":"2026-10-25T06:00:00.000Z"},"timezone":"America/El_Salvador","holidays":["2026-01-01","2026-04-02","2026-04-03","2026-04-04","2026-05-01","2026-05-10","2026-06-17","2026-08-06","2026-09-15","2026-11-02","2026-12-25","2027-01-01","2027-03-25","2027-03-26","2027-03-27","2027-05-01","2027-05-10","2027-06-17","2027-08-06","2027-09-15","2027-11-02","2027-12-25"]}',
   '{"contractId":"a7000000-0000-4000-a000-000000000002","period":{"start":"2026-10-12T06:00:00.000Z","end":"2026-10-25T06:00:00.000Z"},"lines":[{"code":"rental","machineId":"a5000000-0000-4000-a000-000000000003","quantity":11.5,"unit":"day","unitPriceCents":15000,"amountCents":172500,"explanation_es":"Alquiler Excavadora 2 (12–24 oct): 11.5 días × $150.00/día","explanation_en":"Rental Excavadora 2 (Oct 12–24): 11.5 days × $150.00/day"},{"code":"adjustment","machineId":null,"quantity":1,"unit":"flat","unitPriceCents":-5000,"amountCents":-5000,"explanation_es":"Ajuste: Cortesía por retraso en la entrega","explanation_en":"Adjustment: Cortesía por retraso en la entrega"}],"subtotalCents":167500,"taxCents":21775,"totalCents":189275,"taxRatePct":13,"pricesIncludeTax":false,"warnings":[],"engineVersion":"1.0.0"}'),
  ('b8000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'b7000000-0000-4000-a000-000000000001',
   '2026-10-01T06:00:00.000Z', '2026-11-01T06:00:00.000Z', '1.0.0', 362730,
   '{"contractId":"b7000000-0000-4000-a000-000000000001","policy":{"name":"Por día","rates":{"day":12000},"cascade":false,"rounding":"half_day_up","schemaVersion":1},"machines":[{"machineId":"b5000000-0000-4000-a000-000000000001","name":"Excavadora A","onRentAt":"2026-10-01T14:00:00+00:00","offRentAt":null}],"downtime":[{"id":"37ac5571-d8b4-4f3a-b4c8-0ab21f79c866","machineId":"b5000000-0000-4000-a000-000000000001","startedAt":"2026-10-08T16:00:00+00:00","endedAt":"2026-10-09T00:00:00+00:00","reasonCode":"repair","customerStatus":"confirmed"}],"readings":[{"machineId":"b5000000-0000-4000-a000-000000000001","readAt":"2026-10-01T14:00:00+00:00","hourMeter":900,"kind":"shift_start"}],"extras":[{"id":"3a139465-8915-474a-9d33-e8683d82be22","code":"delivery","label":"Entrega","unit":"flat","quantity":1,"unitPriceCents":5000,"at":"2026-10-01T14:00:00+00:00"}],"adjustments":[{"id":"b9000000-0000-4000-a000-000000000001","amountCents":-2000,"reason":"Descuento por pago anticipado"}],"period":{"start":"2026-10-01T06:00:00.000Z","end":"2026-11-01T06:00:00.000Z"},"timezone":"America/El_Salvador","holidays":["2026-01-01","2026-04-02","2026-04-03","2026-04-04","2026-05-01","2026-05-10","2026-06-17","2026-08-06","2026-09-15","2026-11-02","2026-12-25","2027-01-01","2027-03-25","2027-03-26","2027-03-27","2027-05-01","2027-05-10","2027-06-17","2027-08-06","2027-09-15","2027-11-02","2027-12-25"]}',
   '{"contractId":"b7000000-0000-4000-a000-000000000001","period":{"start":"2026-10-01T06:00:00.000Z","end":"2026-11-01T06:00:00.000Z"},"lines":[{"code":"rental","machineId":"b5000000-0000-4000-a000-000000000001","quantity":27,"unit":"day","unitPriceCents":12000,"amountCents":324000,"explanation_es":"Alquiler Excavadora A (1–31 oct): 27 días × $120.00/día","explanation_en":"Rental Excavadora A (Oct 1–31): 27 days × $120.00/day"},{"code":"downtime_credit","machineId":"b5000000-0000-4000-a000-000000000001","quantity":0.5,"unit":"day","unitPriceCents":0,"amountCents":-6000,"explanation_es":"Crédito Excavadora A: 0.5 días por reparación (8 oct)","explanation_en":"Credit Excavadora A: 0.5 days for repair (Oct 8)"},{"code":"extra","machineId":null,"quantity":1,"unit":"flat","unitPriceCents":5000,"amountCents":5000,"explanation_es":"Entrega: $50.00","explanation_en":"Entrega: $50.00"},{"code":"adjustment","machineId":null,"quantity":1,"unit":"flat","unitPriceCents":-2000,"amountCents":-2000,"explanation_es":"Ajuste: Descuento por pago anticipado","explanation_en":"Adjustment: Descuento por pago anticipado"}],"subtotalCents":321000,"taxCents":41730,"totalCents":362730,"taxRatePct":13,"pricesIncludeTax":false,"warnings":[],"engineVersion":"1.0.0"}');

insert into public.adjustments (id, org_id, billing_run_id, amount_cents, reason, created_by) values
  ('a9000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'a8000000-0000-4000-a000-000000000002', -5000,
   'Cortesía por retraso en la entrega', 'a0000000-0000-4000-a000-000000000001'),
  ('b9000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'b8000000-0000-4000-a000-000000000001', -2000,
   'Descuento por pago anticipado', 'b0000000-0000-4000-a000-000000000001');

-- El Roble's first week: issued, half paid, and past its due date.
update public.billing_runs set status = 'issued', number = 1, issued_at = '2026-10-12 09:00-06', due_on = '2026-10-16'
where id = 'a8000000-0000-4000-a000-000000000001';

insert into public.payments (org_id, contract_id, billing_run_id, amount_cents, method, paid_at, reference, recorded_by) values
  ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 'a8000000-0000-4000-a000-000000000001', 50000,
   'transfer', '2026-10-14 12:00-06', 'Transferencia BA 4471', 'a0000000-0000-4000-a000-000000000001'),
  -- An advance with no run: it pays the contract's oldest debt once one is issued.
  ('b1000000-0000-4000-a000-000000000001', 'b7000000-0000-4000-a000-000000000001', null, 50000,
   'cash', '2026-10-15 12:00-06', null, 'b0000000-0000-4000-a000-000000000001');

-- ── WhatsApp (Phase 6) ────────────────────────────────────────────────────────
-- Turned on after the events above, so the seed doesn't queue prompts for them. Locally the
-- outbox runs in dry-run mode (WHATSAPP_DRY_RUN=1): messages are logged, not sent.
update public.orgs set whatsapp_enabled = true where id = 'a1000000-0000-4000-a000-000000000001';
update public.org_members set phone_whatsapp = '+50370009999'
where org_id = 'a1000000-0000-4000-a000-000000000001' and user_id = 'a0000000-0000-4000-a000-000000000001';

insert into public.notifications (org_id, channel, template, "to", payload, status, sent_at, dedupe_key) values
  ('a1000000-0000-4000-a000-000000000001', 'whatsapp', 'owner_alert', '+50370009999',
   '{"kind":"maintenance_overdue","machine":"Excavadora 1","schedule":"Servicio 250 h","overdue_hours":12,"hour_meter":5012,"org":"Alquileres Demo","timezone":"America/El_Salvador"}',
   'sent', '2026-10-15 07:00-06', 'seed:owner_alert'),
  ('b1000000-0000-4000-a000-000000000001', 'whatsapp', 'payment_overdue', '+50370000099', '{}', 'cancelled', null, null);

-- ── Agents (Phase 8) ──────────────────────────────────────────────────────────
-- Every agent on for the demo org. Miguel's number sends field reports over WhatsApp; El Roble's
-- number asks the customer assistant. Agents only call Claude when ANTHROPIC_API_KEY is set.
update public.orgs set agents_enabled = private.agent_names(), payment_plan_max_installments = 3, payment_plan_max_days = 60
where id = 'a1000000-0000-4000-a000-000000000001';
update public.org_members set phone_whatsapp = '+50370008888'
where org_id = 'a1000000-0000-4000-a000-000000000001' and user_id = 'a0000000-0000-4000-a000-000000000002';

-- A field report Miguel sent over WhatsApp, waiting for the owner, and an old copilot question
-- in Otra Empresa (from before it moved to Básico), so every agent table has rows in both orgs.
insert into public.agent_sessions (id, org_id, agent, channel, subject, status, input_tokens, output_tokens, cost_microusd, tool_calls, summary) values
  ('ac000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'field_reporter', 'whatsapp', '+50370008888',
   'done', 3100, 180, 400, 2, 'Miguel: la Excavadora 4 no arranca desde las 7'),
  ('bc000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'owner_copilot', 'dashboard', 'user:b0000000-0000-4000-a000-000000000001',
   'done', 5200, 240, 640, 1, '¿Cuánto me debe Urbanizadora Sur?');

insert into public.agent_usage (org_id, agent, session_id, model, input_tokens, output_tokens, counted_tokens, cost_microusd, at) values
  ('a1000000-0000-4000-a000-000000000001', 'field_reporter', 'ac000000-0000-4000-a000-000000000001', 'claude-haiku-5-5', 3100, 180, 3280, 400, '2026-10-16 07:12-06'),
  ('b1000000-0000-4000-a000-000000000001', 'owner_copilot', 'bc000000-0000-4000-a000-000000000001', 'claude-haiku-5-5', 5200, 240, 5440, 640, '2026-09-20 18:00-06');

insert into public.agent_jobs (org_id, agent, input, dedupe_key, status, attempts, session_id, finished_at) values
  ('a1000000-0000-4000-a000-000000000001', 'field_reporter', '{"channel":"whatsapp","from":"+50370008888","text":"La excavadora 4 no arranca desde las 7"}',
   'wamid.seed1', 'done', 1, 'ac000000-0000-4000-a000-000000000001', '2026-10-16 07:12-06'),
  ('b1000000-0000-4000-a000-000000000001', 'owner_copilot', '{"channel":"dashboard","question":"¿Cuánto me debe Urbanizadora Sur?"}',
   null, 'done', 1, 'bc000000-0000-4000-a000-000000000001', '2026-09-20 18:00-06');

insert into public.agent_drafts (org_id, agent, session_id, kind, summary, payload, related_id, source, reported_by) values
  ('a1000000-0000-4000-a000-000000000001', 'field_reporter', 'ac000000-0000-4000-a000-000000000001', 'downtime',
   'Excavadora 4 detenida desde el 16 oct, 07:00 (reparación): no arranca',
   '{"action":"down","machine_id":"a5000000-0000-4000-a000-000000000002","started_at":"2026-10-16T07:00:00-06:00","reason_code":"repair","notes":"No arranca"}',
   'a5000000-0000-4000-a000-000000000002', '+50370008888', 'a0000000-0000-4000-a000-000000000002');
insert into public.agent_drafts (org_id, agent, session_id, kind, status, summary, payload, related_id, source, reviewed_by, reviewed_at) values
  ('b1000000-0000-4000-a000-000000000001', 'owner_copilot', 'bc000000-0000-4000-a000-000000000001', 'handoff', 'dismissed',
   'Pregunta sin responder', '{"question":"¿Cuánto me debe Urbanizadora Sur?"}', null, 'user:b0000000-0000-4000-a000-000000000001',
   'b0000000-0000-4000-a000-000000000001', '2026-09-20 18:05-06');

-- ── Money sent and expenses ───────────────────────────────────────────────────
-- Carlos sends Miguel money to buy parts and fuel; Miguel accounts for most of it with receipts.
-- The water pump is paid by the company directly.
insert into public.fund_transfers (org_id, sent_at, amount_cents, holder_user_id, holder_name, source, account, transaction_ref, notes, created_by) values
  ('a1000000-0000-4000-a000-000000000001', '2026-10-08 09:00-06', 30000, 'a0000000-0000-4000-a000-000000000002', null,
   'company_account', 'Banco Agrícola ****4521', 'TRF-88213', 'Para repuestos y combustible', 'a0000000-0000-4000-a000-000000000001'),
  ('a1000000-0000-4000-a000-000000000001', '2026-10-15 08:00-06', 5000, 'a0000000-0000-4000-a000-000000000002', null,
   'personal', 'Efectivo de Carlos', null, null, 'a0000000-0000-4000-a000-000000000001'),
  ('b1000000-0000-4000-a000-000000000001', '2026-09-30 09:00-06', 20000, null, 'Encargado de taller',
   'company_account', 'Banco Cuscatlán ****0090', 'TRF-1001', null, 'b0000000-0000-4000-a000-000000000001');

insert into public.expenses (org_id, paid_at, amount_cents, paid_with, holder_user_id, holder_name, source, account, transaction_ref,
                             supplier, ccf_number, supplier_tax_id, part_order_id, fuel_log_id, machine_id, notes, created_by) values
  ('a1000000-0000-4000-a000-000000000001', '2026-10-09 07:40-06', 10450, 'fund', 'a0000000-0000-4000-a000-000000000002', null, null, null, null,
   'Gasolinera Puma Santa Ana', 'CCF-004512', '0614-120399-102-3', null,
   (select id from public.fuel_logs where machine_id = 'a5000000-0000-4000-a000-000000000001' and liters = 95), null, null,
   'a0000000-0000-4000-a000-000000000002'),
  ('a1000000-0000-4000-a000-000000000001', '2026-10-13 10:00-06', 13600, 'fund', 'a0000000-0000-4000-a000-000000000002', null, null, null, null,
   'Hidráulica Centro', 'CCF-1187', '0210-050611-101-7', 'af000000-0000-4000-a000-000000000002', null, null, null,
   'a0000000-0000-4000-a000-000000000002'),
  ('a1000000-0000-4000-a000-000000000001', '2026-10-16 11:00-06', 1500, 'fund', 'a0000000-0000-4000-a000-000000000002', null, null, null, null,
   'Ferretería La Económica', null, null, null, null, 'a5000000-0000-4000-a000-000000000001', 'Grasa y trapos',
   'a0000000-0000-4000-a000-000000000002'),
  ('a1000000-0000-4000-a000-000000000001', '2026-10-13 09:30-06', 18500, 'direct', null, null, 'company_account', 'Banco Agrícola ****4521', 'TRF-88290',
   'Repuestos del Norte', 'CCF-20931', '0614-010190-001-5', 'af000000-0000-4000-a000-000000000003', null, null, 'Pago adelantado de la bomba',
   'a0000000-0000-4000-a000-000000000001'),
  ('b1000000-0000-4000-a000-000000000001', '2026-10-01 07:30-06', 7700, 'fund', null, 'Encargado de taller', null, null, null,
   'Gasolinera', null, null, null, (select id from public.fuel_logs where machine_id = 'b5000000-0000-4000-a000-000000000001' limit 1), null, null,
   'b0000000-0000-4000-a000-000000000001');
