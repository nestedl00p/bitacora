# Bitácora — Build Plan

Oct 14, 2026 · @Nestor

## Context and goals

Bitácora (working name; trademark and domain not yet checked) is a multi-tenant web app that lets small heavy-machinery rental businesses track machines, contracts and downtime, and bill correctly with a billing model each business configures itself. The first customer is Nestor's cousin, who runs a rental yard in El Salvador and currently tracks everything in an Excel schedule.

The core problem: machines go down during a contract (repairs, waiting on parts), and those days must be credited correctly so payments are collected accurately. Today that is reconciled by hand.

Goals for v1:

- Downtime is logged once, at the moment it happens, from the field.
- Billable amounts are computed automatically from a configurable billing policy, never hand-edited.
- Every invoice line explains itself, so customers and the owner can see why a charge or credit exists.
- Reminders surface overdue payments and unresolved downtime without anyone checking a spreadsheet.
- Architecture is generic enough to sell to other small rental yards later (micro-SaaS).

**How a later Claude session should use this doc:** treat it as the spec. Build in the phase order in the Build phases section, keep the billing engine pure and heavily tested, and ask about anything listed under Open questions before hardcoding it.

## Scope

The MVP covers configurable billing, field downtime reporting, WhatsApp confirmations, a dashboard and reminders. Payments and official e-invoicing stay outside the app in v1.

| Area | MVP (v1) | Later | Out of scope |
| --- | --- | --- | --- |
| Fleet | Machines, categories, status, QR code per machine | Photos, maintenance schedules | Parts inventory |
| Contracts | Customer, machines, start/end, policy snapshot | Multi-site jobs, contract PDF | E-signature |
| Billing | Configurable policy, engine, billing summary per period | Customer-specific rate overrides | Full accounting ledger |
| Downtime | QR report down/up, reason codes, customer confirm, disputes | Telematics auto-detection |  |
| Payments | Manual payment recording (cash, transfer) | Local payment links (Wompi, N1co) | Stripe in El Salvador |
| Invoicing | Billing summary export (PDF/CSV) for the accountant | DTE provider integration | Building our own DTE issuer |
| Notifications | WhatsApp templates, daily reminder job | Email fallback | SMS |
| Data import | One-time Excel/CSV import of current schedule |  |  |
| Tenancy | Multi-tenant from day one, one owner + staff roles | Self-serve signup, subscription billing |  |

## Tech stack and architecture

One Next.js app on Vercel talks to Supabase; all billing math runs in a pure engine package that both the dashboard and the scheduled jobs call.

&#91;embedded content: system architecture · 3 layers\]

Field reports and customer replies flow into the app, the engine turns them into billing lines, and everything is stored in Postgres with Row Level Security per org.

Stack: Next.js (App Router) + TypeScript, Tailwind + shadcn/ui, Supabase (Postgres, Auth, Storage, pg\_cron or Edge Functions), Vercel (hosting + Cron), Zod (shared validation), Vitest + fast-check (tests), next-intl (i18n), a PWA layer (e.g. Serwist) for the offline QR reporter, and WhatsApp Business Platform via Meta Cloud API or Twilio.

## Data model

Every business table carries `org_id`, and Supabase Row Level Security restricts rows to members of that org. Money is stored as integer cents (USD); timestamps as `timestamptz`, displayed in the org's time zone (default `America/El_Salvador`).

| Table | Key columns | Notes |
| --- | --- | --- |
| `orgs` | id, name, country, currency, timezone, locale, default\_policy\_id | One per rental business |
| `org_members` | org\_id, user\_id, role (owner, staff) | Links Supabase auth users to orgs |
| `customers` | id, org\_id, name, tax\_id, phone\_whatsapp, email, notes | `phone_whatsapp` in E.164 format |
| `machine_categories` | id, org\_id, name, default\_policy\_id | Optional policy override per category |
| `machines` | id, org\_id, category\_id, name, serial, status (available, rented, down, retired), qr\_token | `qr_token` is a random unguessable string |
| `billing_policies` | id, org\_id, name, current\_version\_id, is\_preset | The editable policy |
| `billing_policy_versions` | id, policy\_id, version, config (jsonb), created\_at | Immutable; every edit creates a new version |
| `contracts` | id, org\_id, customer\_id, start\_at, end\_at (nullable), status, policy\_version\_id, policy\_snapshot (jsonb) | Snapshot frozen at signing |
| `contract_machines` | contract\_id, machine\_id, rate\_overrides (jsonb), on\_rent\_at, off\_rent\_at | A contract can hold several machines |
| `downtime_events` | id, org\_id, machine\_id, contract\_id, started\_at, ended\_at, reason\_code, reported\_by, source (qr, dashboard), customer\_status (pending, confirmed, disputed), notes | Open event = `ended_at` null |
| `usage_readings` | id, machine\_id, contract\_id, read\_at, hour\_meter | Needed only for hour-based policies |
| `extras` | id, contract\_id, kind (delivery, pickup, operator, fuel, other), quantity, unit\_price\_cents | One-off or per-unit charges |
| `billing_runs` | id, contract\_id, period\_start, period\_end, engine\_version, result (jsonb), total\_cents, status (draft, issued, void) | Stores the full engine output and explanations |
| `payments` | id, org\_id, contract\_id, billing\_run\_id, amount\_cents, method, paid\_at, reference | Manual entry in v1 |
| `adjustments` | id, billing\_run\_id, amount\_cents, reason, created\_by | Manual escape hatch, reason required |
| `notifications` | id, org\_id, channel, template, to, payload, status, related\_id, sent\_at | Outbox for WhatsApp and reminders |
| `audit_log` | id, org\_id, actor, action, entity, entity\_id, diff, at | Who changed what |

Rules:

- Never mutate a `billing_policy_versions` row or an issued `billing_runs` row; void and re-run instead.
- Two open downtime events on the same machine are not allowed (partial unique index on `machine_id where ended_at is null`).
- The QR report endpoint writes through a server route using the service role, scoped by `qr_token`, never through the client.

## Configurable billing policy

Each business chooses its own billing model through a policy config validated by one Zod schema shared by the UI, API and engine. Resolution order for a contract: contract rate overrides, then machine category policy, then the org default policy.

Knobs the schema must support:

| Knob | Options | Default |
| --- | --- | --- |
| Rate basis | hour, day, week, month (any subset with prices) | day |
| Best-rate cascade | on/off; caps days at week price, weeks at month price | on |
| Month definition | calendar month or 28 days (4-week) | 28 days |
| Usage limits | hours per day/week/month, overtime multiplier, or off | off |
| Minimum charge | unit + value (e.g. 1 day, 4 hours) | 1 day |
| Billable days | weekdays list; holidays list per org | Mon–Sat |
| Downtime credit | grace hours, credited reason codes, non-credited reason codes, requires customer confirmation yes/no | 4 h grace; repair and parts credited |
| Rounding | prorate, round up to half day, round up to full day, round to nearest hour | half day up |
| Extras | delivery, pickup, operator per day, fuel per unit, custom | none |
| Tax | rate % and whether prices include tax | 13% IVA, excluded (confirm) |

Schema sketch for `packages/billing/schema.ts`:

```typescript
export const PolicySchema = z.object({
  name: z.string(),
  rates: z.object({
    hour: z.number().int().optional(),   // cents
    day: z.number().int().optional(),
    week: z.number().int().optional(),
    month: z.number().int().optional(),
  }).refine(r => Object.values(r).some(Boolean)),
  cascade: z.boolean().default(true),
  monthDefinition: z.enum(["calendar", "28days"]).default("28days"),
  usage: z.object({
    hoursPerDay: z.number(), hoursPerWeek: z.number(), hoursPerMonth: z.number(),
    overtimeMultiplier: z.number().min(1),
  }).nullable().default(null),
  minimum: z.object({ unit: z.enum(["hour", "day"]), value: z.number() }),
  billableWeekdays: z.array(z.number().min(0).max(6)),
  downtime: z.object({
    graceHours: z.number().min(0),
    creditedReasons: z.array(z.string()),
    nonCreditedReasons: z.array(z.string()),
    requireCustomerConfirmation: z.boolean(),
  }),
  rounding: z.enum(["prorate", "half_day_up", "full_day_up", "nearest_hour"]),
  extras: z.array(z.object({ code: z.string(), label: z.string(), unit: z.enum(["flat", "per_day", "per_unit"]), priceCents: z.number().int() })),
  tax: z.object({ ratePct: z.number(), pricesIncludeTax: z.boolean() }),
  schemaVersion: z.literal(1),
});
```

Presets shipped in v1 (Spanish names in the UI):

1. **Por día** — day rate only, no cascade, half-day rounding.
2. **Mejor tarifa** — day, week and month rates with cascade on.
3. **Por horas** — hour rate from hour-meter readings, minimum 4 hours.
4. **Turno con horas extra** — day/week/month rates with 8/40/160-hour limits and 1.5x overtime.

Versioning: editing a policy creates a new `billing_policy_versions` row. A contract stores `policy_snapshot` at signing, so later edits never re-price existing contracts. `schemaVersion` allows migrating old snapshots if the schema changes.

Policy editor UI: presets as cards, an advanced form generated from the schema, and a live preview panel that runs a sample contract (with one downtime event) through the engine and shows the resulting line items as the user edits.

## Billing engine

The engine is a pure, deterministic TypeScript function with no database or network access: `calculate(input) → BillingResult`. It lives in `packages/billing` and is the most heavily tested part of the system.

Input: the contract (machines, on/off-rent times, rate overrides), the policy snapshot, downtime events, usage readings, extras, the billing period, and the org's time zone and holidays.

Output: `lines[]` (each with `code`, `machineId`, `quantity`, `unit`, `unitPriceCents`, `amountCents`, and `explanation_es` / `explanation_en`), subtotal, tax, total, `warnings[]` (e.g. unconfirmed downtime, missing hour readings), and `engineVersion`.

Pipeline, run per machine on the contract, then summed:

1. **Resolve the period** — clip contract on/off-rent times to the billing period, in the org time zone.
2. **Build the billable calendar** — remove non-billable weekdays and holidays.
3. **Subtract downtime** — for each event, apply grace hours, check the reason code against credited/non-credited lists, and skip events that require customer confirmation and are still pending (emit a warning instead).
4. **Round** — apply the rounding rule to the remaining billable time.
5. **Price the time** — hour basis uses readings; otherwise apply the best-rate cascade (fill months, then weeks, then days, and cap each tier at the next tier's price).
6. **Apply usage limits** — compare hour-meter usage against the allowance and add overtime lines.
7. **Apply the minimum charge.**
8. **Add extras.**
9. **Add manual adjustments.**
10. **Compute tax and totals.**

Each step appends human-readable explanations, for example: "Crédito: 3 días por reparación (12–14 oct)". Those strings are what the customer sees, so they must be clear in Spanish.

Test plan:

- Vitest unit tests per step, plus golden-file fixtures: a contract, policy and events in, the expected `BillingResult` out.
- Fixtures to write first: daily with no downtime; daily with a 2-day repair; downtime under the grace period; customer-damage downtime (no credit); 9 days with cascade (week + 2 days vs capped); hour-based with overtime; minimum charge; contract spanning a month boundary; downtime spanning two billing periods; machine swapped mid-contract.
- Property tests (fast-check): total never negative; adding credited downtime never increases the total; cascade never charges more than pure daily pricing.
- All money in integer cents; round once, at the line level, with a documented rule.

## Downtime reporting

Downtime is reported in the field by scanning a QR sticker on the machine, and the customer confirms each event over WhatsApp. A confirmed event is billing-ready; a disputed one is flagged for the owner.

QR flow:

1. Each machine has a printable QR label (generated in the app, PDF sheet of labels) pointing to `/m/{qr_token}`.
2. The page shows the machine name, current contract and status, and two large buttons: **Máquina detenida** and **Máquina operando**.
3. Reporting requires a 4–6 digit staff PIN (per org member) instead of a full login. Rate-limit by token and IP.
4. "Detenida" asks for a reason code (reparación, espera de repuestos, daño del cliente, clima, otro), optional note and photo, then opens a downtime event.
5. "Operando" closes the open event. The owner can also open, edit or close events from the dashboard, which is logged in `audit_log`.

Offline: build the reporter as a PWA. If there is no signal, queue the report in IndexedDB with the device's timestamp and sync when back online. The server keeps both the reported time and the received time.

Customer confirmation via WhatsApp:

1. When an event opens, send a template message to the customer: machine, start time, reason, with quick-reply buttons **Confirmar** / **No estoy de acuerdo**.
2. Same when the event closes, with the total downtime.
3. A webhook receives replies and sets `customer_status` to confirmed or disputed.
4. No reply after a configurable window (e.g. 48 h): auto-confirm or leave pending, per policy setting.
5. Disputed events appear in a dashboard queue with both sides' notes; the owner resolves them.

WhatsApp setup: WhatsApp Business Platform through Meta's Cloud API directly or a provider such as Twilio. Message templates must be pre-approved by Meta, so draft them early in Spanish. Keep all sends in the `notifications` outbox table and send them from a background job, never inline in a request.

## Reminders, notifications and dashboard

A daily scheduled job (Vercel Cron or Supabase pg\_cron calling an Edge Function, 7:00 local time) scans for the conditions below and writes to the `notifications` outbox. A second job drains the outbox and sends.

| Reminder | Trigger | Goes to |
| --- | --- | --- |
| Payment overdue | Issued billing run unpaid past due date (default 7 days) | Customer (WhatsApp), owner (digest) |
| Downtime still open | Event open longer than N days (default 3) | Owner |
| Downtime unconfirmed | Customer hasn't replied within the window | Customer reminder, then owner |
| Downtime disputed | Customer replied "No estoy de acuerdo" | Owner, immediately |
| Contract ending | End date within 3 days | Owner and customer |
| Billing period closing | Period ends tomorrow | Owner, to review the draft run |
| Missing hour readings | Hour-based contract with no reading this period | Owner |

Owner daily digest: one WhatsApp message summarizing everything that needs attention, with a link to the dashboard.

Dashboard (mobile-first, the owner runs the business from his phone):

- **Flota:** every machine with status (available, rented, down), customer and days in current state.
- **Requiere atención:** open and disputed downtime, overdue payments, draft billing runs ready to review.
- **Contratos:** active contracts with amount billed, paid and outstanding.
- **Cobros:** billing runs by status; record a payment; export billing summary as PDF or CSV.
- **Configuración:** billing policies with the live preview, machines and QR labels, staff and PINs, WhatsApp templates.

## El Salvador localization

The app is Spanish-first and USD-only, payments are recorded manually in v1, and official e-invoices are issued outside the app. The points below come from general knowledge, not a fresh lookup; verify each before building on it.

- **Language:** Spanish (es-SV) as the default locale, with next-intl or similar so English can be added. Customer-facing explanations and WhatsApp templates are written in Spanish first.
- **Currency:** El Salvador uses the US dollar, so store integer cents and format as `$1,234.56`. Bitcoin acceptance is not needed for v1.
- **Time zone:** `America/El_Salvador` (UTC−6, no daylight saving).
- **Tax:** IVA is 13% (confirm with the cousin's accountant whether his prices include it).
- **E-invoicing:** Ministerio de Hacienda requires electronic tax documents (DTE) for many businesses. The app produces a billing summary; the accountant or an authorized DTE provider issues the official invoice. Integrating a DTE provider's API is a later phase.
- **Payments:** Stripe does not support merchants in El Salvador, so v1 records cash and bank transfers manually. Later options to evaluate: Wompi (Banco Agrícola), N1co, PayPal.
- **Phone numbers:** +503 prefix, 8 digits; store in E.164.
- **Holidays:** seed national holidays (including Semana Santa and August festivities) as an editable per-org list.

## Agents

Agents handle the messy human edges (conversations, voice notes, messy spreadsheets, review), while the deterministic engine keeps doing all billing math. Rule: agents read, draft and propose; the engine calculates; a human approves anything that touches money.

| Agent | Input | Writes (always draft/pending) | Model tier |
| --- | --- | --- | --- |
| Policy setup | Owner describes billing in plain Spanish | Draft policy JSON, validated by Zod, shown in live preview | Sonnet |
| WhatsApp field reporter | Operator text or voice note ("la retro 3 no arranca desde las 10") | Pending downtime event matched to machine, reason, start time | Haiku |
| Customer assistant | Customer questions on WhatsApp (balance, charges, contract end) | Replies from read-only tools; hands off to owner when unsure | Sonnet |
| Excel import | Uploaded spreadsheet | Import preview with field mapping and flagged rows | Sonnet |
| Billing reviewer | Draft billing runs | Warnings on the run (open downtime, unusual totals, missing readings) | Haiku, via Batch API |
| Collections | Overdue balances and customer history | Draft reminder messages; payment plans only within owner-set limits | Haiku |
| Owner copilot and digest | Owner questions; nightly data | Answers via read-only, RLS-scoped queries; daily digest; repeat-breakdown alerts | Haiku, Sonnet for questions |

Implementation:

- Claude API with tool use. Tools are thin wrappers over existing server functions (e.g. `createDowntimeDraft`, `getContractBalance`, `proposePolicy`); agents never get raw database access or the service role.
- Every tool call runs with the org's scope and is logged in `audit_log` with `actor = agent:<name>` and the triggering input.
- Agents can't issue billing runs, record payments, change issued data or send business-initiated messages without owner approval (except pre-approved templates).
- Store agent conversations in an `agent_sessions` table (org\_id, agent, channel, summary, token usage) and summarize long WhatsApp threads instead of resending them.
- Voice notes need a separate speech-to-text step before the agent sees them.
- Spanish prompts and few-shot examples from real (anonymized) messages; an eval set per agent (e.g. 50 field reports with expected extracted events) run in CI.

Cost controls: default to Haiku and escalate only when needed; prompt caching for system prompts and tool definitions; Batch API for non-urgent work; per-org monthly token caps and a max tool-call count per conversation; meter usage per org. Approximate cost at one small yard is $10–20/month at roughly $1/$5 (Haiku) and $3/$15 (Sonnet) per million input/output tokens; check [current pricing](https://docs.claude.com/en/docs/about-claude/pricing) before budgeting. WhatsApp per-message fees from Meta may exceed the AI cost at volume.

## Build phases

Build in seven phases, engine first and agents last, because billing correctness is the product. Each phase ends with its acceptance criteria passing.

1. **Billing engine package.** Zod schema, presets, pipeline, fixtures and property tests in `packages/billing`. *Done when:* all listed fixtures pass and the 4 presets produce expected results; no database involved.
2. **Foundation.** Next.js app, Supabase project, auth, orgs and members, RLS on every table, migrations, seed script with a demo org. *Done when:* a user from org A can't read any row of org B (tested).
3. **Fleet, customers, contracts, policies.** CRUD screens, policy editor with live preview, contract creation with policy snapshot, Excel/CSV importer. *Done when:* the cousin's current Excel schedule imports cleanly and a contract shows a correct draft bill.
4. **Downtime reporting.** QR labels, `/m/{qr_token}` PWA page with PIN, offline queue, dashboard event management. *Done when:* a report made offline syncs and changes the draft bill correctly.
5. **WhatsApp and reminders.** Outbox, sender job, approved templates, confirm/dispute webhook, daily reminder job and owner digest. *Done when:* a full down → confirm → up → bill cycle runs without manual steps.
6. **Billing runs and payments.** Issue/void runs, manual payments, adjustments, PDF/CSV billing summary, outstanding balances. *Done when:* the cousin runs one real billing period in parallel with Excel and the totals match or the differences are explained.
7. **Agents.** Shared agent runtime (tool registry, org scoping, audit logging, token metering, caps), then agents in this order: policy setup, WhatsApp field reporter, customer assistant, billing reviewer, owner digest, Excel import, collections, owner copilot. *Done when:* each agent passes its eval set, every agent write lands as a draft or pending record, and monthly AI cost per org is visible on an admin screen.

Suggested repo structure:

```
/apps/web                 Next.js (App Router), UI + route handlers
  /app/(dashboard)        Owner dashboard
  /app/m/[token]          QR reporter (PWA)
  /app/api/whatsapp       Webhook
  /app/api/cron           Reminder + outbox jobs
/packages/billing         Pure engine, schema, presets, tests
/packages/db              Supabase types, queries
/supabase/migrations      SQL migrations + RLS policies
/supabase/seed.sql        Demo org, machines, contracts
```

## Pricing and viability

Price by fleet size, undercut US rental software, and lead with what it lacks: Spanish-first, WhatsApp-native, downtime-aware billing. A Pro customer at $69/month should yield roughly 70–80% gross margin.

Competitor reference points: Booqable from $29/month, EZRentOut from $59/month (2 users, 1 location), Quipli from $6,000/year ([Software Advice](https://www.softwareadvice.com/website-builder/booqable-profile), [G2](https://g2.com/products/quipli/pricing)).

| Plan | Price (USD/month) | Fleet and users | Includes |
| --- | --- | --- | --- |
| Básico | 29 | Up to 10 machines, 2 users | QR downtime reporting, billing engine, 1 policy, manual WhatsApp links |
| Pro | 69 | Up to 30 machines, 5 users | All presets, WhatsApp automation and confirmations, reminders, AI field reporter and billing reviewer |
| Flota | 149 | Up to 75 machines, unlimited users | All agents (customer assistant, collections, copilot), priority support |
| Custom | Quote | 75+ machines | Multi-branch, DTE integration |

- Annual billing: 2 months free.
- Onboarding fee: $99–199 for Excel import and printed QR labels.
- The cousin uses it free in exchange for feedback and a testimonial; the next 10 customers get 40% off for life.
- Pitch: one miscalculated week on a $300/day machine costs more than a year of Básico.
- Enforce plan limits (machines, users, agents, monthly AI tokens) in the data model from Phase 2 so pricing needs no rework later.

Unit economics per Pro customer (estimates): AI $5–15, WhatsApp fees a few dollars, payment processing about 4%, plus fixed hosting of a few dozen dollars a month shared across all customers.

| Stage | Timeline | Target | Signal it's working |
| --- | --- | --- | --- |
| Validation | Months 0–3 | Cousin runs one full billing cycle | It catches errors he would have missed |
| Pilots | Months 3–6 | 5–10 paying yards beyond the cousin | They pay without heavy discounting |
| Traction | 6–12 months | 15–25 customers, about $1–1.5k MRR | Monthly churn under 5% |
| Ramen profitable | 12–18 months | 50+ customers, about $3–4k MRR | Referrals bring new customers |
| Real business | 24+ months | 150+ customers, about $10k MRR | Requires expansion beyond El Salvador |

Main risk is market size: El Salvador likely has dozens to low hundreds of rental yards, enough to validate but not to scale. Expansion path: rest of Central America, Mexico, then Spanish-speaking yard owners in the US.

Kill criteria: fewer than 5 paying customers beyond the cousin after 6 months, or onboarding that takes more than 2 hours per customer, means rethinking positioning before building more.

Sales channels: WhatsApp outreach, referrals from the cousin, heavy-equipment dealers and local construction associations; live demos beat ads in this market.

## Open questions and handoff

These need answers from the cousin before the matching phase starts; the engine design does not depend on them.

- [ ] How does he bill today: daily, weekly, monthly, by hours, or a mix? Which preset is his starting point?
- [ ] How many machines and active contracts at a typical time?
- [ ] Share his Excel schedule (names blurred) for the importer and for parallel-run testing.
- [ ] Who reports downtime in practice: his staff, the customer's operator, or both?
- [ ] Do customers already message him on WhatsApp? Does he have a WhatsApp Business number to use?
- [ ] Do his prices include IVA? Who issues his DTE invoices today?
- [ ] Billing cadence: per contract end, weekly, or monthly? Payment due terms?
- [ ] Does he credit downtime when the customer caused the damage? Any grace period today?

Instructions for the next Claude session:

- Start with Phase 1 and build the engine as a standalone package with tests before any UI or database work.
- Do not hardcode any billing rule; every rule must come from the policy config.
- Keep money in integer cents and time-zone handling explicit (use date-fns-tz or Temporal).
- When a requirement is ambiguous, check this doc's Open questions; if it's not covered, ask Nestor instead of guessing.
- Write user-facing text in Spanish; code, comments and identifiers in English.
