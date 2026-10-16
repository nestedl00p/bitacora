-- Bitácora core schema. Every business table carries org_id; child tables reference their
-- parents through (org_id, id) so a row can never point at another org's data.
-- Money is integer cents (USD); timestamps are timestamptz shown in the org's time zone.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ── Plans (pricing tiers; limits enforced by triggers) ────────────────────────
create table public.plans (
  id text primary key,
  name text not null,
  price_cents integer not null check (price_cents >= 0),
  max_machines integer check (max_machines > 0),        -- null = unlimited
  max_users integer check (max_users > 0),              -- null = unlimited
  agents text[] not null default '{}',
  monthly_ai_tokens bigint not null default 0 check (monthly_ai_tokens >= 0)
);

insert into public.plans (id, name, price_cents, max_machines, max_users, agents, monthly_ai_tokens) values
  ('basico', 'Básico', 2900, 10, 2, '{}', 0),
  ('pro', 'Pro', 6900, 30, 5, '{field_reporter,billing_reviewer}', 2000000),
  ('flota', 'Flota', 14900, 75, null,
    '{policy_setup,field_reporter,customer_assistant,excel_import,billing_reviewer,collections,owner_copilot}', 10000000),
  ('custom', 'Custom', 0, null, null,
    '{policy_setup,field_reporter,customer_assistant,excel_import,billing_reviewer,collections,owner_copilot}', 50000000);

-- ── Enums ─────────────────────────────────────────────────────────────────────
create type public.member_role as enum ('owner', 'staff');
create type public.machine_status as enum ('available', 'rented', 'down', 'retired');
create type public.contract_status as enum ('draft', 'active', 'closed', 'cancelled');
create type public.downtime_source as enum ('qr', 'dashboard', 'whatsapp', 'import');
create type public.confirmation_status as enum ('pending', 'confirmed', 'disputed');
create type public.extra_kind as enum ('delivery', 'pickup', 'operator', 'fuel', 'other');
create type public.extra_unit as enum ('flat', 'per_day', 'per_unit');
create type public.billing_run_status as enum ('draft', 'issued', 'void');
create type public.payment_method as enum ('cash', 'transfer', 'check', 'card', 'other');
create type public.notification_channel as enum ('whatsapp', 'email');
create type public.notification_status as enum ('queued', 'sending', 'sent', 'failed', 'cancelled');

-- ── Orgs and members ──────────────────────────────────────────────────────────
create table public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  country char(2) not null default 'SV',
  currency char(3) not null default 'USD',
  timezone text not null default 'America/El_Salvador',
  locale text not null default 'es-SV',
  plan_id text not null default 'basico' references public.plans (id),
  default_policy_id uuid,
  created_at timestamptz not null default now()
);

create table public.org_members (
  org_id uuid not null references public.orgs (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'staff',
  display_name text,
  pin_hash text, -- staff PIN for the QR reporter (Phase 4)
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index org_members_user_idx on public.org_members (user_id);

create table public.holidays (
  org_id uuid not null references public.orgs (id) on delete cascade,
  date date not null,
  name text not null,
  primary key (org_id, date)
);

-- ── Customers and fleet ───────────────────────────────────────────────────────
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  tax_id text,
  phone_whatsapp text check (phone_whatsapp ~ '^\+[1-9][0-9]{7,14}$'), -- E.164
  email text,
  notes text,
  created_at timestamptz not null default now(),
  unique (org_id, id)
);

create table public.billing_policies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  name text not null,
  current_version_id uuid,
  is_preset boolean not null default false,
  preset_id text,
  created_at timestamptz not null default now(),
  unique (org_id, id)
);

-- Immutable: every edit inserts a new version.
create table public.billing_policy_versions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  policy_id uuid not null,
  version integer not null check (version > 0),
  config jsonb not null check (jsonb_typeof(config) = 'object' and config ->> 'schemaVersion' = '1'),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (policy_id, version),
  unique (org_id, id),
  foreign key (org_id, policy_id) references public.billing_policies (org_id, id) on delete cascade
);

alter table public.billing_policies
  add foreign key (org_id, current_version_id)
  references public.billing_policy_versions (org_id, id) deferrable initially deferred;

alter table public.orgs
  add foreign key (id, default_policy_id)
  references public.billing_policies (org_id, id) deferrable initially deferred;

create table public.machine_categories (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  name text not null,
  default_policy_id uuid,
  unique (org_id, id),
  foreign key (org_id, default_policy_id) references public.billing_policies (org_id, id)
);

create table public.machines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  category_id uuid,
  name text not null check (length(trim(name)) > 0),
  serial text,
  status public.machine_status not null default 'available',
  -- 144 random bits, URL-safe; the QR label points to /m/{qr_token}.
  qr_token text not null unique default
    replace(translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_'), '=', ''),
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, category_id) references public.machine_categories (org_id, id)
);

-- ── Contracts ─────────────────────────────────────────────────────────────────
create table public.contracts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  customer_id uuid not null,
  start_at timestamptz not null,
  end_at timestamptz check (end_at is null or end_at >= start_at),
  status public.contract_status not null default 'draft',
  policy_version_id uuid not null,
  policy_snapshot jsonb not null check (jsonb_typeof(policy_snapshot) = 'object'), -- frozen at signing
  notes text,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, customer_id) references public.customers (org_id, id),
  foreign key (org_id, policy_version_id) references public.billing_policy_versions (org_id, id)
);

create table public.contract_machines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  contract_id uuid not null,
  machine_id uuid not null,
  slot text, -- rows sharing a slot are priced as one rental (machine swaps)
  rate_overrides jsonb check (rate_overrides is null or jsonb_typeof(rate_overrides) = 'object'),
  on_rent_at timestamptz not null,
  off_rent_at timestamptz check (off_rent_at is null or off_rent_at >= on_rent_at),
  unique (org_id, id),
  foreign key (org_id, contract_id) references public.contracts (org_id, id) on delete cascade,
  foreign key (org_id, machine_id) references public.machines (org_id, id)
);

-- ── Downtime and usage ────────────────────────────────────────────────────────
create table public.downtime_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  machine_id uuid not null,
  contract_id uuid,
  started_at timestamptz not null,        -- as reported (device time for offline reports)
  ended_at timestamptz check (ended_at is null or ended_at >= started_at),
  received_at timestamptz not null default now(), -- when the server got it
  reason_code text not null,
  reported_by uuid references auth.users (id) on delete set null,
  source public.downtime_source not null default 'dashboard',
  customer_status public.confirmation_status not null default 'pending',
  notes text,
  photo_path text,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, machine_id) references public.machines (org_id, id),
  foreign key (org_id, contract_id) references public.contracts (org_id, id)
);
-- At most one open event per machine.
create unique index downtime_one_open_per_machine on public.downtime_events (machine_id) where ended_at is null;

create table public.usage_readings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  machine_id uuid not null,
  contract_id uuid,
  read_at timestamptz not null,
  hour_meter numeric(10, 1) not null check (hour_meter >= 0),
  recorded_by uuid references auth.users (id) on delete set null,
  foreign key (org_id, machine_id) references public.machines (org_id, id),
  foreign key (org_id, contract_id) references public.contracts (org_id, id)
);

create table public.extras (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  contract_id uuid not null,
  machine_id uuid,
  kind public.extra_kind not null,
  code text not null,
  label text,
  unit public.extra_unit,
  quantity numeric(12, 2) check (quantity > 0),
  unit_price_cents integer check (unit_price_cents >= 0),
  charged_at timestamptz, -- flat/per_unit extras bill in the period containing this instant
  foreign key (org_id, contract_id) references public.contracts (org_id, id) on delete cascade,
  foreign key (org_id, machine_id) references public.machines (org_id, id)
);

-- ── Billing and payments ──────────────────────────────────────────────────────
create table public.billing_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  contract_id uuid not null,
  period_start timestamptz not null,
  period_end timestamptz not null check (period_end > period_start),
  engine_version text not null,
  input jsonb not null,  -- exact engine input, so a run can be reproduced
  result jsonb not null,
  total_cents integer not null check (total_cents >= 0),
  status public.billing_run_status not null default 'draft',
  due_on date,
  issued_at timestamptz,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  foreign key (org_id, contract_id) references public.contracts (org_id, id)
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  contract_id uuid not null,
  billing_run_id uuid,
  amount_cents integer not null check (amount_cents > 0),
  method public.payment_method not null,
  paid_at timestamptz not null,
  reference text,
  recorded_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (org_id, contract_id) references public.contracts (org_id, id),
  foreign key (org_id, billing_run_id) references public.billing_runs (org_id, id)
);

create table public.adjustments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  billing_run_id uuid not null,
  amount_cents integer not null check (amount_cents <> 0),
  reason text not null check (length(trim(reason)) > 0),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (org_id, billing_run_id) references public.billing_runs (org_id, id)
);

-- ── Outbox and audit ──────────────────────────────────────────────────────────
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  channel public.notification_channel not null,
  template text not null,
  "to" text not null,
  payload jsonb not null default '{}',
  status public.notification_status not null default 'queued',
  related_id uuid,
  attempts integer not null default 0,
  last_error text,
  send_after timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_queue_idx on public.notifications (status, send_after) where status = 'queued';

create table public.audit_log (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.orgs (id) on delete cascade,
  actor text not null,
  action text not null,
  entity text not null,
  entity_id text,
  diff jsonb,
  at timestamptz not null default now()
);
create index audit_log_org_at_idx on public.audit_log (org_id, at desc);

-- Lookups used by RLS and the dashboard.
create index customers_org_idx on public.customers (org_id);
create index machines_org_idx on public.machines (org_id);
create index contracts_org_idx on public.contracts (org_id);
create index contract_machines_contract_idx on public.contract_machines (contract_id);
create index downtime_events_org_idx on public.downtime_events (org_id, started_at desc);
create index usage_readings_machine_idx on public.usage_readings (machine_id, read_at);
create index billing_runs_contract_idx on public.billing_runs (contract_id, period_start);
create index payments_contract_idx on public.payments (contract_id);
