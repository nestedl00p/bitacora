-- Money sent and what it paid for. The company sends money to whoever is in charge of buying
-- (a team member, or someone outside the app by name); that person records each expense with its
-- receipt, and what they received minus what they accounted for is what they still owe. The
-- company can also pay a supplier directly. Either way, an expense keeps the supplier's tax
-- document (CCF number, NIT/NRC) and where the money came from, and links to the repair, parts
-- order or fuel fill it paid, so the yearly cost report never counts it twice.

create type public.money_source as enum ('company_account', 'cash', 'personal', 'other');

-- ── Money sent ────────────────────────────────────────────────────────────────
create table public.fund_transfers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  sent_at timestamptz not null,
  amount_cents integer not null check (amount_cents > 0),
  -- Who received it: a member of the org, or a name for someone outside the app.
  holder_user_id uuid,
  holder_name text check (holder_name is null or length(trim(holder_name)) > 0),
  source public.money_source not null,
  -- Which bank account, or a note on where the cash came from.
  account text,
  -- Transfer or deposit number.
  transaction_ref text,
  notes text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  check ((holder_user_id is null) <> (holder_name is null)),
  foreign key (org_id, holder_user_id) references public.org_members (org_id, user_id)
);
create index fund_transfers_org_idx on public.fund_transfers (org_id, sent_at desc);

-- ── Expenses ──────────────────────────────────────────────────────────────────
create type public.expense_payment as enum ('fund', 'direct');

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs (id) on delete cascade,
  paid_at timestamptz not null,
  amount_cents integer not null check (amount_cents > 0),
  -- fund: paid with money a person received (holder_*); direct: paid by the company (source …).
  paid_with public.expense_payment not null,
  holder_user_id uuid,
  holder_name text check (holder_name is null or length(trim(holder_name)) > 0),
  source public.money_source,
  account text,
  transaction_ref text,
  supplier text,
  -- Comprobante de Crédito Fiscal: its number, and the supplier's NIT/NRC.
  ccf_number text check (ccf_number is null or length(trim(ccf_number)) > 0),
  supplier_tax_id text,
  receipt_path text,
  -- What it paid for: at most one of these. With none, a machine (other expenses on it) or
  -- nothing (general expenses).
  maintenance_event_id uuid,
  part_order_id uuid,
  fuel_log_id uuid,
  machine_id uuid,
  notes text,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, id),
  check (
    paid_with = 'fund' and (holder_user_id is null) <> (holder_name is null) and source is null
    or paid_with = 'direct' and holder_user_id is null and holder_name is null and source is not null
  ),
  check (num_nonnulls(maintenance_event_id, part_order_id, fuel_log_id) <= 1),
  foreign key (org_id, holder_user_id) references public.org_members (org_id, user_id),
  foreign key (org_id, maintenance_event_id) references public.maintenance_events (org_id, id) on delete set null (maintenance_event_id),
  foreign key (org_id, part_order_id) references public.part_orders (org_id, id) on delete set null (part_order_id),
  foreign key (org_id, fuel_log_id) references public.fuel_logs (org_id, id) on delete set null (fuel_log_id),
  foreign key (org_id, machine_id) references public.machines (org_id, id) on delete set null (machine_id)
);
create index expenses_org_idx on public.expenses (org_id, paid_at desc);
create index expenses_event_idx on public.expenses (maintenance_event_id);
create index expenses_order_idx on public.expenses (part_order_id);
create index expenses_fuel_idx on public.expenses (fuel_log_id);

-- A linked expense takes its machine from what it paid, so per-machine totals don't depend on
-- the form filling it in.
create function private.before_expense_write() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.maintenance_event_id is not null then
    select machine_id into new.machine_id from public.maintenance_events where id = new.maintenance_event_id;
  elsif new.fuel_log_id is not null then
    select machine_id into new.machine_id from public.fuel_logs where id = new.fuel_log_id;
  elsif new.part_order_id is not null then
    select machine_id into new.machine_id from public.part_orders where id = new.part_order_id;
  end if;
  return new;
end $$;

create trigger before_write before insert or update on public.expenses
  for each row execute function private.before_expense_write();

-- What each person received and what they accounted for. Keyed by member or name.
create view public.fund_balances with (security_invoker = true) as
  select
    org_id,
    holder_user_id,
    holder_name,
    sum(received_cents)::bigint as received_cents,
    sum(spent_cents)::bigint as spent_cents,
    (sum(received_cents) - sum(spent_cents))::bigint as balance_cents,
    max(last_received_at) as last_received_at,
    max(last_spent_at) as last_spent_at
  from (
    select org_id, holder_user_id, holder_name, amount_cents as received_cents, 0 as spent_cents,
           sent_at as last_received_at, null::timestamptz as last_spent_at
    from public.fund_transfers
    union all
    select org_id, holder_user_id, holder_name, 0, amount_cents, null, paid_at
    from public.expenses where paid_with = 'fund'
  ) m
  group by org_id, holder_user_id, holder_name;
grant select on public.fund_balances to authenticated;
revoke all on public.fund_balances from anon;

-- ── RLS ───────────────────────────────────────────────────────────────────────
-- Every member sees the money (the person in charge needs their balance). Owners send money;
-- any member records an expense and corrects their own; owners correct any and delete.
alter table public.fund_transfers enable row level security;
create policy fund_transfers_select on public.fund_transfers for select to authenticated using (private.is_member(org_id));
create policy fund_transfers_insert on public.fund_transfers for insert to authenticated with check (private.is_owner(org_id));
create policy fund_transfers_update on public.fund_transfers for update to authenticated
  using (private.is_owner(org_id)) with check (private.is_owner(org_id));
create policy fund_transfers_delete on public.fund_transfers for delete to authenticated using (private.is_owner(org_id));

alter table public.expenses enable row level security;
create policy expenses_select on public.expenses for select to authenticated using (private.is_member(org_id));
create policy expenses_insert on public.expenses for insert to authenticated with check (private.is_member(org_id));
create policy expenses_update on public.expenses for update to authenticated
  using (private.is_owner(org_id) or (private.is_member(org_id) and created_by = (select auth.uid())))
  with check (private.is_owner(org_id) or (private.is_member(org_id) and created_by = (select auth.uid())));
create policy expenses_delete on public.expenses for delete to authenticated using (private.is_owner(org_id));

create trigger audit after insert or update or delete on public.fund_transfers for each row execute function private.audit();
create trigger audit after insert or update or delete on public.expenses for each row execute function private.audit();

-- ── Receipts ──────────────────────────────────────────────────────────────────
-- Private bucket; paths are {org_id}/{expense_id}.{ext}. The server action uploads with the
-- service role after checking the member; members read their org's receipts through signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy receipts_read on storage.objects for select to authenticated
  using (
    bucket_id = 'receipts'
    and (storage.foldername(name))[1] in (
      select m.org_id::text from public.org_members m where m.user_id = (select auth.uid())
    )
  );
