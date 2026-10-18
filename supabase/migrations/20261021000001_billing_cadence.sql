-- Billing cadence and payment terms: how often each contract is billed and how long the customer
-- has to pay. The org sets the defaults; a contract can override either one. They decide which
-- periods the app drafts and the due date it proposes when issuing. They are not pricing, so they
-- live outside the policy snapshot and can change after signing.
create type public.billing_cadence as enum (
  'monthly',      -- calendar months
  'semimonthly',  -- 1st–15th and 16th–end of month (quincenal)
  'weekly',       -- Monday to Sunday
  'contract_end'  -- one bill for the whole contract, once it has an end date
);

alter table public.orgs
  add column billing_cadence public.billing_cadence not null default 'monthly',
  add column payment_terms_days integer not null default 7 check (payment_terms_days between 0 and 180);
grant update (billing_cadence, payment_terms_days) on public.orgs to authenticated;

-- Null means "use the org's".
alter table public.contracts
  add column billing_cadence public.billing_cadence,
  add column payment_terms_days integer check (payment_terms_days between 0 and 180);
