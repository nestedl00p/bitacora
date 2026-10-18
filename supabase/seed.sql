-- Local development seed. Two orgs so isolation can be tested: every table gets rows in both.
-- Test logins (local only):
--   owner@demo.test / staff@demo.test  → Alquileres Demo (Pro)
--   owner@otra.test                    → Otra Empresa (Básico)
-- Password for all three: demo-password-123
-- QR reporter PINs (Alquileres Demo): Carlos 1470, Mario 2580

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
  ('a0000000-0000-4000-a000-000000000002'::uuid, 'staff@demo.test', 'Mario (taller)'),
  ('b0000000-0000-4000-a000-000000000001'::uuid, 'owner@otra.test', 'Ana (dueña)')
) as u(id, email, name);

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id, u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email), 'email', now(), now(), now()
from auth.users u where u.email like '%.test';

-- ── Orgs and members ──────────────────────────────────────────────────────────
insert into public.orgs (id, name, plan_id) values
  ('a1000000-0000-4000-a000-000000000001', 'Alquileres Demo', 'pro'),
  ('b1000000-0000-4000-a000-000000000001', 'Otra Empresa', 'basico');

insert into public.org_members (org_id, user_id, role, display_name) values
  ('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000001', 'owner', 'Carlos'),
  ('a1000000-0000-4000-a000-000000000001', 'a0000000-0000-4000-a000-000000000002', 'staff', 'Mario'),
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
  ('a4000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'Retroexcavadoras', null),
  ('a4000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'Compactadoras', 'a2000000-0000-4000-a000-000000000002'),
  ('b4000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'Excavadoras', null);

insert into public.machines (id, org_id, category_id, name, serial, status) values
  ('a5000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'a4000000-0000-4000-a000-000000000001', 'Retro 3', 'CAT416-0003', 'rented'),
  ('a5000000-0000-4000-a000-000000000002', 'a1000000-0000-4000-a000-000000000001', 'a4000000-0000-4000-a000-000000000001', 'Retro 5', 'CAT416-0005', 'available'),
  ('a5000000-0000-4000-a000-000000000003', 'a1000000-0000-4000-a000-000000000001', 'a4000000-0000-4000-a000-000000000002', 'Compactadora 1', 'BW211-0001', 'rented'),
  ('a5000000-0000-4000-a000-000000000004', 'a1000000-0000-4000-a000-000000000001', 'a4000000-0000-4000-a000-000000000001', 'Retro 1', 'JCB3CX-0001', 'down'),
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

insert into public.contract_machines (org_id, contract_id, machine_id, slot, on_rent_at, off_rent_at) values
  ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001', 'retro', '2026-10-05 08:00-06', null),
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

insert into public.maintenance_events (org_id, machine_id, schedule_id, performed_at, hour_meter, notes, recorded_by) values
  ('a1000000-0000-4000-a000-000000000001', 'a5000000-0000-4000-a000-000000000001',
    (select id from public.maintenance_schedules where category_id = 'a4000000-0000-4000-a000-000000000001'),
    '2026-09-01 09:00-06', 4020.0, 'Servicio 250 h en patio', 'a0000000-0000-4000-a000-000000000002'),
  ('b1000000-0000-4000-a000-000000000001', 'b5000000-0000-4000-a000-000000000001',
    (select id from public.maintenance_schedules where category_id = 'b4000000-0000-4000-a000-000000000001'),
    '2026-08-15 09:00-06', 700.0, 'Servicio 250 h', 'b0000000-0000-4000-a000-000000000001');

insert into public.extras (org_id, contract_id, machine_id, kind, code, label, unit, quantity, unit_price_cents, charged_at) values
  ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000001', null, 'delivery', 'delivery', 'Entrega en obra', 'flat', 1, 6000, '2026-10-05 08:00-06'),
  ('b1000000-0000-4000-a000-000000000001', 'b7000000-0000-4000-a000-000000000001', null, 'delivery', 'delivery', 'Entrega', 'flat', 1, 5000, '2026-10-01 08:00-06');

-- ── Billing and payments (placeholders until Phase 7 creates real runs) ───────
insert into public.billing_runs (id, org_id, contract_id, period_start, period_end, engine_version, input, result, total_cents, status, due_on, issued_at) values
  ('a8000000-0000-4000-a000-000000000001', 'a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000002',
   '2026-10-01 00:00-06', '2026-11-01 00:00-06', '1.0.0', '{}', '{"lines":[]}', 152550, 'issued', '2026-11-08', '2026-11-01 09:00-06'),
  ('b8000000-0000-4000-a000-000000000001', 'b1000000-0000-4000-a000-000000000001', 'b7000000-0000-4000-a000-000000000001',
   '2026-10-01 00:00-06', '2026-11-01 00:00-06', '1.0.0', '{}', '{"lines":[]}', 300000, 'draft', null, null);

insert into public.payments (org_id, contract_id, billing_run_id, amount_cents, method, paid_at, reference) values
  ('a1000000-0000-4000-a000-000000000001', 'a7000000-0000-4000-a000-000000000002', 'a8000000-0000-4000-a000-000000000001', 100000, 'transfer', '2026-11-03 10:00-06', 'Transferencia BA 4471'),
  ('b1000000-0000-4000-a000-000000000001', 'b7000000-0000-4000-a000-000000000001', null, 50000, 'cash', '2026-10-15 10:00-06', null);

insert into public.adjustments (org_id, billing_run_id, amount_cents, reason) values
  ('a1000000-0000-4000-a000-000000000001', 'a8000000-0000-4000-a000-000000000001', -5000, 'Cortesía por retraso en la entrega'),
  ('b1000000-0000-4000-a000-000000000001', 'b8000000-0000-4000-a000-000000000001', -2000, 'Descuento por pago anticipado');

-- ── WhatsApp (Phase 6) ────────────────────────────────────────────────────────
-- Turned on after the events above, so the seed doesn't queue prompts for them. Locally the
-- outbox runs in dry-run mode (WHATSAPP_DRY_RUN=1): messages are logged, not sent.
update public.orgs set whatsapp_enabled = true where id = 'a1000000-0000-4000-a000-000000000001';
update public.org_members set phone_whatsapp = '+50370009999'
where org_id = 'a1000000-0000-4000-a000-000000000001' and user_id = 'a0000000-0000-4000-a000-000000000001';

insert into public.notifications (org_id, channel, template, "to", payload, status, sent_at, dedupe_key) values
  ('a1000000-0000-4000-a000-000000000001', 'whatsapp', 'owner_alert', '+50370009999',
   '{"kind":"maintenance_overdue","machine":"Retro 1","schedule":"Servicio 250 h","overdue_hours":12,"hour_meter":5012,"org":"Alquileres Demo","timezone":"America/El_Salvador"}',
   'sent', '2026-10-15 07:00-06', 'seed:owner_alert'),
  ('b1000000-0000-4000-a000-000000000001', 'whatsapp', 'payment_overdue', '+50370000099', '{}', 'cancelled', null, null);
