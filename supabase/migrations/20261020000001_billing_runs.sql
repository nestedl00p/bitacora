-- Phase 7: billing runs, adjustments and payments.
-- The engine runs in the app (packages/billing). A run stores the exact engine input and result
-- for one contract and period. Drafts are recalculated freely; issuing freezes a run and gives
-- it the org's next number; an issued run is never edited, only voided (and re-run). Payments
-- are recorded by hand. What a customer still owes comes from the balance views at the end.

-- ── Runs ──────────────────────────────────────────────────────────────────────
alter table public.billing_runs
  add column number integer; -- per org, assigned when the run is issued: "Cobro N.º 12"

create unique index billing_runs_number_idx on public.billing_runs (org_id, number);
create index billing_runs_org_status_idx on public.billing_runs (org_id, status, period_end);

alter table public.billing_runs
  add constraint billing_runs_issued_fields
    check (status = 'draft' or (number is not null and issued_at is not null and due_on is not null)),
  add constraint billing_runs_void_fields
    check (status <> 'void' or (voided_at is not null and length(trim(void_reason)) > 0)),
  -- total_cents is a copy of the engine's total, kept for queries.
  add constraint billing_runs_total_matches
    check (total_cents = (result ->> 'totalCents')::integer),
  -- One live run per contract and moment: a period is billed once, unless its run is voided.
  add constraint billing_runs_no_overlap
    exclude using gist (contract_id with =, tstzrange(period_start, period_end) with &&) where (status <> 'void');

-- Only signed contracts are billed: a draft contract's policy isn't frozen yet.
create function private.before_billing_run_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.contracts c
    where c.id = new.contract_id and c.org_id = new.org_id and c.status in ('active', 'closed')
  ) then
    raise exception 'only signed contracts can be billed' using errcode = 'P0001', hint = 'contract_unsigned';
  end if;
  return new;
end $$;

create trigger before_insert before insert on public.billing_runs
  for each row execute function private.before_billing_run_insert();

-- Issues a draft: freezes it, numbers it and sets the due date. The app recalculates the draft
-- right before calling this, so what gets issued is what the owner reviewed. Owners only.
create function public.issue_billing_run(p_run uuid, p_due_on date) returns integer
language plpgsql set search_path = '' as $$
declare
  v_org uuid;
  v_status public.billing_run_status;
  n integer;
begin
  select org_id, status into v_org, v_status from public.billing_runs where id = p_run;
  if v_org is null then
    raise exception 'billing run not found' using errcode = 'P0002';
  end if;
  if not private.is_owner(v_org) then
    raise exception 'only owners issue billing runs' using errcode = '42501';
  end if;
  if v_status <> 'draft' then
    raise exception 'only draft billing runs can be issued' using errcode = 'P0001', hint = 'run_not_draft';
  end if;
  if p_due_on is null then
    raise exception 'a due date is required' using errcode = '22023';
  end if;

  -- Numbers are consecutive per org; the lock keeps two owners issuing at once from colliding.
  perform pg_advisory_xact_lock(hashtextextended('billing_runs:' || v_org::text, 0));
  select coalesce(max(number), 0) + 1 into n from public.billing_runs where org_id = v_org;
  update public.billing_runs
    set status = 'issued', number = n, issued_at = now(), due_on = p_due_on
    where id = p_run and status = 'draft';
  if not found then
    raise exception 'only draft billing runs can be issued' using errcode = 'P0001', hint = 'run_not_draft';
  end if;
  return n;
end $$;

revoke all on function public.issue_billing_run(uuid, date) from public, anon;
grant execute on function public.issue_billing_run(uuid, date) to authenticated;

-- ── Adjustments ───────────────────────────────────────────────────────────────
-- An adjustment is an engine input (pipeline step 9, taxed like any line), so it belongs to a
-- draft: adding or removing one recalculates the draft. An issued run's adjustments are frozen
-- with it; changing one means voiding the run and running the period again.
alter table public.adjustments drop constraint adjustments_org_id_billing_run_id_fkey;
alter table public.adjustments add constraint adjustments_org_id_billing_run_id_fkey
  foreign key (org_id, billing_run_id) references public.billing_runs (org_id, id) on delete cascade;
create index adjustments_run_idx on public.adjustments (billing_run_id);

create function private.guard_adjustment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_status public.billing_run_status;
begin
  select status into v_status from public.billing_runs where id = coalesce(new.billing_run_id, old.billing_run_id);
  -- Deleting a draft run takes its adjustments with it (the run row is already gone).
  if tg_op = 'DELETE' and v_status is null then
    return old;
  end if;
  -- Moving an adjustment to another run needs both runs to be drafts.
  if tg_op = 'UPDATE' and new.billing_run_id <> old.billing_run_id then
    select case when status = 'draft' then v_status end into v_status from public.billing_runs where id = old.billing_run_id;
  end if;
  if v_status is distinct from 'draft' then
    raise exception 'adjustments can only change on a draft billing run' using errcode = 'P0001', hint = 'run_not_draft';
  end if;
  return coalesce(new, old);
end $$;

create trigger guard before insert or update or delete on public.adjustments
  for each row execute function private.guard_adjustment();

-- ── Payments ──────────────────────────────────────────────────────────────────
-- A payment belongs to a contract and may name the issued run it pays. One without a run (an
-- advance, or a run that was later voided) pays the contract's oldest debts first.
create index payments_run_idx on public.payments (billing_run_id);

create function private.guard_payment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.billing_run_id is not null
     and (tg_op = 'INSERT' or new.billing_run_id is distinct from old.billing_run_id)
     and not exists (
       select 1 from public.billing_runs r
       where r.id = new.billing_run_id and r.contract_id = new.contract_id and r.status = 'issued'
     ) then
    raise exception 'a payment can only go to an issued run of its own contract' using errcode = 'P0001', hint = 'payment_run';
  end if;
  return new;
end $$;

create trigger guard before insert or update on public.payments
  for each row execute function private.guard_payment();

-- ── Balances ──────────────────────────────────────────────────────────────────
-- What is owed, per issued run and per contract. Both views run as the caller, so RLS applies.
--
-- Per run: payments that name the run pay it first. Then the contract's pool (payments without
-- a live run, plus anything paid on a run beyond its total) pays the remaining runs oldest
-- due date first. So an advance or an overpayment never leaves an older run looking overdue.
create view public.billing_run_balances with (security_invoker = true) as
with runs as (
  select
    r.id, r.org_id, r.contract_id, r.number, r.due_on, r.total_cents,
    coalesce((select sum(p.amount_cents) from public.payments p where p.billing_run_id = r.id), 0)::bigint as paid_direct
  from public.billing_runs r
  where r.status = 'issued'
),
pool as (
  select x.contract_id, sum(x.cents)::bigint as cents
  from (
    select p.contract_id, p.amount_cents::bigint as cents
    from public.payments p
    left join public.billing_runs r on r.id = p.billing_run_id and r.status = 'issued'
    where r.id is null
    union all
    select contract_id, paid_direct - total_cents from runs where paid_direct > total_cents
  ) x
  group by x.contract_id
),
owed as (
  select
    runs.*,
    greatest(runs.total_cents - runs.paid_direct, 0) as unpaid,
    coalesce(sum(greatest(runs.total_cents - runs.paid_direct, 0)) over (
      partition by runs.contract_id order by runs.due_on, runs.number
      rows between unbounded preceding and 1 preceding
    ), 0) as unpaid_before
  from runs
)
select
  o.id as billing_run_id,
  o.org_id,
  o.contract_id,
  o.total_cents,
  (o.total_cents - o.unpaid + a.applied)::integer as paid_cents,
  (o.unpaid - a.applied)::integer as outstanding_cents,
  o.due_on
from owed o
left join pool on pool.contract_id = o.contract_id
cross join lateral (
  select least(o.unpaid, greatest(coalesce(pool.cents, 0) - o.unpaid_before, 0)) as applied
) a;

-- Per contract: issued totals minus every payment. Negative means the customer has credit.
create view public.contract_balances with (security_invoker = true) as
select
  c.id as contract_id,
  c.org_id,
  coalesce(b.billed, 0)::integer as billed_cents,
  coalesce(p.paid, 0)::integer as paid_cents,
  (coalesce(b.billed, 0) - coalesce(p.paid, 0))::integer as balance_cents
from public.contracts c
left join lateral (
  select sum(r.total_cents) as billed from public.billing_runs r where r.contract_id = c.id and r.status = 'issued'
) b on true
left join lateral (
  select sum(x.amount_cents) as paid from public.payments x where x.contract_id = c.id
) p on true;

revoke all on public.billing_run_balances, public.contract_balances from anon;
grant select on public.billing_run_balances, public.contract_balances to authenticated;
