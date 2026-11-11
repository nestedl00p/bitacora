# Bitácora

Multi-tenant billing for small heavy-machinery rental yards, with field downtime reporting. The spec is [docs/build-plan.md](docs/build-plan.md).

## Status

- [x] **Phase 1 — Billing engine** (`packages/billing`): schema, 4 presets, 10-step pipeline, golden fixtures, property tests. Semantics that need sign-off are listed in [packages/billing/README.md](packages/billing/README.md#semantics-decided-while-building-confirm-with-nestor).
- [x] **Phase 2 — Foundation**: Supabase schema with RLS on every table, audit log, immutability and plan-limit triggers, seed with two orgs, pgTAP + API isolation tests (`supabase/`, `packages/db`), and a Next.js 16 app with login, org creation and the dashboard shell (`apps/web`).
- [ ] **Phase 3 — Fleet, customers, contracts, policies** (built; acceptance waits on the real Excel file): machines, categories and customers screens; policy editor with presets and a live engine preview (every save is a new version); contracts with policy snapshots frozen at signing, machine swaps, returns, extras and a draft bill for any period; spreadsheet importer (.xlsx/.csv, column mapping, row-level preview, all-or-nothing, safe to re-run). Decisions to confirm are [below](#phase-3-decisions-to-confirm-with-nestor).
- [x] **Phase 4 — Downtime reporting**: a printable PDF sheet of QR labels (or one label per machine), and a no-login page at `/m/{qr_token}` with two big buttons. Staff report with their own PIN (set in Ajustes); PINs are hashed outside the API schema and rate limited by label and by IP. Reports go into an offline queue (IndexedDB) and a service worker keeps the page openable without signal. Each report keeps the phone's time and the time it reached the server, and resending one is harmless. The dashboard opens, closes, edits and deletes events, with change history from the audit log. Events on a machine can't overlap, and staff can't confirm downtime for the customer. Decisions to confirm are [below](#phase-4-decisions-to-confirm-with-nestor).
- [ ] **Phase 5 — Daily readings and maintenance** (built; acceptance waits on the cousin's real dashboard photos for the photo-reader accuracy test): shift-start/end hour-meter readings with a photo from the QR page (offline included), reading flags, `packages/maintenance` (250 h schedules, due-soon/overdue, missing shifts), Mantenimiento screen, service recording, and the Claude photo check behind a per-org setting.
- [ ] **Phase 6 — WhatsApp and reminders** (built and tested in dry-run mode; live sending waits on a WhatsApp Business number and Meta's approval of the templates): an outbox every message goes through, a sender job for the Meta Cloud API with retries, and a signed webhook. When downtime opens, closes or is corrected, the customer is asked to confirm with a button. A dispute alerts the owner at once and keeps what the customer wrote. An hourly reminders job sends unanswered-downtime reminders (or auto-confirms, per policy), overdue-payment and contract-ending messages, and maintenance-overdue alerts, plus the owners' 7:00 digest. Set it up in Ajustes → WhatsApp. Setup and decisions to confirm are [below](#phase-6-whatsapp).
- [ ] **Phase 7 — Billing runs and payments** (built; acceptance waits on the cousin running one real period next to his Excel): bill each contract on its own cadence (monthly, every two weeks, weekly or once at the end, with payment terms in days; set per org in Ajustes and per contract), save any period as a draft run or draft every pending period at once, add discounts or charges, issue it (numbered per org, frozen with its exact engine input and result), void and re-run, record cash, transfer and other payments by hand, and see what's owed per run, per contract and in total. Each run has a PDF billing summary, and Cobros exports a CSV of runs or of bill lines for the accountant. Decisions to confirm are [below](#phase-7-decisions-to-confirm-with-nestor).
- [ ] **Phase 8 — Agents** (built and tested with a scripted model; acceptance waits on running the eval sets with an Anthropic API key): a shared runtime (`packages/agents`) that checks the plan, the owner's on/off switch and the monthly token cap before every model call, meters every call, audits every tool call as `agent:<name>`, and lets agents write only pending drafts. Seven agents on top: field reports over WhatsApp (text or a dashboard photo) that the owner applies from Atención, a WhatsApp assistant that answers customers about their own account and hands the rest to the owner, a policy assistant in the policy editor, column suggestions in the importer, a billing reviewer on draft runs (Batch API), collection reminders the owner sends from their WhatsApp, and an owner copilot that answers questions, writes the morning digest and spots repeat breakdowns. Each has an eval set (50 field reports, 8–15 cases for the others). Usage and cost per org are in Ajustes → Asistentes, and across orgs at `/admin/ia`. Setup and decisions to confirm are [below](#phase-8-agents).

## Layout

```
apps/web              Next.js 16 (App Router), Spanish UI via next-intl, Supabase auth via @supabase/ssr
  src/lib/whatsapp    Message templates, Meta sender, webhook parsing, outbox drain
  src/lib/reminders   The hourly reminders job (pure planner + loader)
  src/lib/billing     Billing runs: draft/refresh, periods, PDF summary, CSV export
  src/lib/agents      Agent host over Supabase, data ports, WhatsApp jobs, billing reviews, collections
  src/app/admin       The backoffice: onboarding and managing companies, AI cost (ADMIN_EMAILS only)
packages/agents       Agent runtime, the seven agents and their eval sets (no database)
packages/billing      Pure billing engine (no database)
packages/maintenance  Pure service-due math and reading checks
packages/db           Generated Supabase types, the rows → engine input loader, API-level tests
supabase/migrations   Schema, RLS, triggers
supabase/seed.sql     Two demo orgs (logins and password are in the file header)
supabase/tests        pgTAP tests
```

## Hosted demo

To put the app online on Vercel and Supabase with the demo data, follow [DEPLOY.md](DEPLOY.md).

## Maintenance-only release

Set `APP_MODE=maintenance` (in `apps/web/.env.local`, or in Vercel's environment variables) to ship fleet, downtime, hour-meter readings and maintenance before contracts and billing are in use. The Contratos and Cobros tabs, the copilot, and the billing, WhatsApp, agents, policies and holidays sections of Ajustes are hidden, and their pages redirect to Mantenimiento. Atención lists only service due, readings to review, missing readings and open downtime, and downtime has no customer confirmation. Nothing in the database changes: unset it to turn everything back on. Screenshots are in [docs/screenshots/maintenance-only](docs/screenshots/maintenance-only).

## Machine costs

Every service and repair needs its cost: labor and anything else, typed in US$ (0 when there was none). Parts are added on top at their stock cost. Services recorded before costs were required show "Sin costo" and are listed in Atención until someone fills one in.

- **Repairs** are recorded from the machine's page, next to services. A repair can name the stop it fixed and close it. Each repair shows how long it held: hours and days until that machine's next repair, or "sin fallas desde hace…" while it holds. The machine page also shows the average time between repairs.
- **Parts** (Mantenimiento → Repuestos) are one shared stock. An order is pending until it's marked received; then its parts enter stock and the order can't change. An order can be for a machine (a repair waiting on a part). Using a part on a service or repair takes it out of stock at the average cost of everything received. Deleting the service or repair puts the part back. Pending orders past their date and parts below their minimum show in Atención.
- **Fuel**: operators log fills from the QR page (the amount and, optionally, the hour meter, with no price). The office logs fills from the machine's page and adds the cost; fills without a cost show in Atención.
  - Each org measures fuel in liters or US gallons (Ajustes → Unidad de combustible). Fills are always stored in liters. Forms on the dashboard and the QR page take the org's unit, and everything that shows fuel uses it. Changing the unit changes nothing already recorded. The yearly costs CSV keeps its column in liters.
  - The machine's main figure is the average consumption: total fuel ÷ hours worked over the fills shown, with the date it covers. Each fill's rate is marked approximate (≈), because it assumes a full tank each time: that fill's amount divided by the hours since the previous fill with an hour meter.
- **Costos** (Mantenimiento → Costos, owners only): per machine and per year, income against expenses (services, repairs, parts used and fuel) and the margin, with a CSV export. Income is the issued bills' lines for that machine, counted by the end of the billed period, plus income entered by hand per machine and month for work that isn't billed in Bitácora. In maintenance-only mode there are no bills, so it's the income entered by hand. Bill lines that aren't for one machine (contract-wide charges and discounts) count in the total only.

Screenshots are in [docs/screenshots/machine-costs](docs/screenshots/machine-costs).

### Service ladder

Each category starts with four levels: 250, 500, 1000 and 4000 h. A bigger service includes the smaller ones whose interval divides it: recording the 1000 h service also counts as the 500 h and the 250 h, and their counters restart from it. After the 4000 h service the whole cycle starts over. When several levels fall due at about the same hour (within the smaller one's warning window) they show as one, for example "Servicio 1000 h · incluye Servicio 500 h, Servicio 250 h", and the service form picks that one. Owners edit a category's levels in Flota → Categorías. A machine with a different cycle (another top level, or none) gets a ladder of its own from its page; turning it off goes back to the category's. A level with no service recorded yet counts from the machine's first hour-meter reading, so record each machine's last 500/1000/4000 h service once to set its counters right.

### Parts lists and cross-references

Each level of a ladder can list the parts its service changes, like the mechanic's "Gama de mantenimiento" sheets. Owners edit the lists in Flota → Categorías, or on a machine's own ladder; staff can see them. Put each part on the lowest level that changes it. A part listed on several levels counts once, at its largest quantity.

- **Recording a service fills its parts**: the level's list plus those of the levels it includes. A 1000 h service brings the 1000, 500 and 250 h lists. Parts in stock become rows (at most what's on hand). A part short in stock is listed as "Faltan en bodega", and a listed part taken off the form shows as "De la lista, sin usar" with a button to bring the list back. A repair starts with no parts.
- **Different models in one category**: give the machine its own ladder from its page. The category's levels and their lists are copied, ready to change for that machine.
- **Cross-references**: a part keeps its main number and can add the same part from other makers (the OEM number, Donaldson, Fleetguard, any brand) on its page. The same maker can't have the same number twice on one part, ignoring case and spaces. Repuestos searches by name or by any of those numbers, also ignoring case and spaces. A part's page also shows which service lists include it.

Repairs also show how long the machine was stopped, and how much of that was waiting for parts: the time the machine's parts orders were pending during the stop (a stop reported as "waiting for parts" counts whole). Mantenimiento → Repuestos shows each supplier's average delivery time.

## Inspection report

Recording a service or repair also records the mechanic's technical report (the "Reporte técnico"). The checklist has 20 points in five systems: engine, hydraulics, undercarriage, cab and electrical, and implements and structure. Each point is rated Bien, Atención, Falla or N/A, or left unchecked. "Marcar el resto en buen estado" fills in every point not yet rated. The final condition is required: Operativo, Operativo con restricciones or Inoperativo.

- **The condition means whether the machine can work.** It's chosen on its own: a machine with open findings can still be Operativo.
- **Findings** are points rated Atención or Falla, and each needs a note saying what's wrong. A finding stays open until someone marks it resolved, with what was done, from the service's page. It also closes when a later service or repair of that machine rates the same point again; one entered late for an earlier date closes nothing. Deleting that later service reopens the findings it closed.
- Open findings are listed in Atención (failures first) and on the machine's page. Each service in the machine's history shows its condition.
- The checklist stays as recorded. Services recorded before inspections have none.

The checklist's points are defined in `packages/maintenance/src/inspection.ts`, and their labels are in `apps/web/messages/es.json`.

## Payments

Mantenimiento → Pagos records the money sent to whoever is in charge of buying, and what it paid for.

- **Money sent** (owners): date, amount, who received it (a team member, or a name for someone outside the app), where it came from (company account, cash, personal money, other), the account and the transaction number.
- **Expenses** (anyone; staff can correct only their own): amount, supplier, CCF number and the supplier's NIT/NRC, a photo or PDF of the receipt, and what it paid for: a service or repair, a parts order, a fuel fill, other expenses of a machine, or general expenses. It is paid either with money a person received or directly by the company (with the account and transaction number). Each repair, order and fill page lists its payments and links to record one; paying a fill that had no price gives it that price.
- **Balances**: what each person received minus what they accounted for. Atención lists balances with no movement for 14 days, expenses without a CCF and money not sent from the company account (from the last 90 days).
- The yearly cost report doesn't count a linked payment twice: the repair, parts and fuel costs already include it. Payments for a machine that aren't linked to anything count as its other expenses; general expenses count in the total only. Pagos has a CSV of the year's expenses, with CCF numbers, for the accountant.

Screenshots are in [docs/screenshots/payments](docs/screenshots/payments).

## Backoffice

`/admin` is where the platform's own staff onboard a company and look after it. Only the emails in `ADMIN_EMAILS` (comma separated) get in; everyone else gets a 404. Locally that's `owner@demo.test`.

- **Clientes** (`/admin`): every company with its stage, plan, machines and users against the plan's limits, and the last time someone there did something. Filter by stage or search by name. The tiles count companies still being set up and the monthly plan revenue (suspended companies left out).
- **Nuevo cliente**: the company's name, plan, time zone and fuel unit, and the owner's name and email. It creates the company with the four preset policies and the holidays, like self-serve sign-up does. An owner without an account gets the invitation email to set a password; one who has an account is added straight away.
- **A company's page**:
  - *Puesta en marcha*: four steps read from its data (the owner signed in, machines loaded, someone besides the owner added, a first reading or stop reported) and two ticked by hand (QR labels delivered, setup fee paid).
  - *Equipo*: add or remove people. For someone who hasn't signed in yet, make a one-time link to send them by hand when the invitation email got lost. It works once and lasts as long as the project's email links do (an hour by default).
  - *Datos y plan*: rename, change plan, time zone or fuel unit. Moving to a smaller plan removes nothing; it stops new machines and people past the limit.
  - *Contacto y notas*: a phone and notes the company never sees.
  - *Acceso*: suspend or restore. A suspended company's members land on a page that says access is paused. **This closes the web dashboard only**: the QR reporter and the phone app keep working.

A stage is worked out, not set: *Invitado* until an owner signs in, *En instalación* until there are machines and a first field report, then *Activo*. *Suspendido* wins over all three.

The backoffice reads and writes with the service role, so `requireAdmin()` (`apps/web/src/lib/admin.ts`) at the top of every page and action is the only gate. Changes to a company go through the `admin_*` database functions, which only the service role can call and which write `admin:<email>` as the actor in the audit log. There is no delete: a company's policy versions and issued bills are immutable, so suspend instead.

## Local development

Needs Node 24 and Docker Desktop running.

```bash
npm install
npm run db:start      # local Supabase (first run pulls images)
npm run db:reset      # apply migrations + seed
npm run env:local     # write apps/web/.env.local from the local stack (includes the server-only secret key)
npm run dev           # http://localhost:3000
```

Tests:

```bash
npm test              # billing engine, agents runtime + web unit tests (importer, parsing)
npm run test:db       # pgTAP + API tests + the agents end to end (local stack must be running)
npm run typecheck
```

After a schema change, regenerate types with `npm run db:types`.

### QR reporter

Seeded PINs: Carlos 1470, Miguel 2580. Each machine page has its QR code, a "open reporter" link and a label PDF. To scan a label with a phone, set `APP_URL` in `apps/web/.env.local` to an address the phone can reach (for example `http://192.168.1.10:3000`). Over plain http on a LAN the offline queue still works, but browsers only run the service worker on https or localhost, so the page won't open without signal there.

Test offline behaviour on a production build (`npm run build`, then the `web-prod` launch config on port 3100): the dev server's runtime doesn't hydrate without its hot-reload connection.

### WhatsApp locally

`npm run env:local` sets `WHATSAPP_DRY_RUN=1`, so the outbox job logs each message to the dev server console instead of sending it. The seeded org has WhatsApp turned on, and Carlos's number is set to receive owner alerts. The jobs run when called with the local cron secret:

```bash
curl -H "Authorization: Bearer local-cron-secret" http://localhost:3000/api/cron/outbox
```

```bash
curl -H "Authorization: Bearer local-cron-secret" http://localhost:3000/api/cron/reminders
```

To fake a customer's reply, POST a Meta-shaped webhook body to `/api/whatsapp`, signed with `sha256=` plus the HMAC-SHA256 of the raw body under `local-app-secret` (see `apps/web/test/whatsapp.test.ts`).

## Phase 3 decisions to confirm with Nestor

The build plan didn't settle these. Each one is easy to change.

1. **Importer layout.** One row per machine on a contract. Rows with the same contract number, or else the same customer and start date, become one contract. Customers, machines and categories are matched by name, ignoring case and spaces. Existing records only get empty fields filled in. Built as a generic column mapper because the real schedule hasn't been seen yet; if it's a calendar grid (machines × days), that needs its own parser.
2. **Dates without a time.** A start date means 00:00, and an end date counts the whole day (the machine comes off rent at midnight after it). Rentals that already ended are imported as closed contracts, and everything else as signed.
3. **Re-importing** skips a contract with the same customer, start and contract number. A machine double-booked against an existing active contract makes the whole import fail, with the machine named in the error.
4. **A category's policy beats the contract's policy** for machines in that category (resolution order from the plan: rate overrides → category policy → contract/org policy). The contract page says which policy each machine is billed under.
5. **Special rates** override only the tiers given; the rest come from the policy. Swapping a machine carries its special rates to the replacement, which shares the slot so the cascade doesn't restart.
6. **Machine status** (available, rented, down) is now kept by database triggers on contracts and downtime. A rental that starts or ends in the future only flips the status when something on that machine changes, until the Phase 5 daily job runs.
7. **Signing** re-takes the policy snapshot from the policy's current version. Drafts don't freeze anything. Drafts can only be cancelled, never deleted, so they stay in the audit log.
8. **Draft bill period** defaults to the current calendar month, clipped to the contract (for a past or future contract, its last or first month). Any range can be picked. Since Phase 7 it starts after the last day already billed, so it can be saved as a draft run.
9. **One-off extras** (delivery, pickup) are charged in the period containing their date, which defaults to the day they're added.
10. **Only owners** edit policies and categories and import spreadsheets. Staff can create and sign contracts, add machines and extras, and edit customers and machines.

## Phase 4 decisions to confirm with Nestor

1. **PINs identify people.** A PIN alone says who's reporting, so PINs are unique within an org, and trivial ones (1111, 1234, 9876…) are refused. Each person sets their own PIN; owners can set or clear anyone's. The "already in use" message does tell a member that someone in the org has that PIN.
2. **Rate limits.** Five wrong PINs on one label in 15 minutes lock that label for 15 minutes, even for the right PIN. Twenty failures from one IP do the same for that IP.
3. **Offline reports keep the phone's time,** with two limits: a time ahead of the server is pulled back to now, and reports older than 7 days are refused (log those from the dashboard). A report older than what's already recorded for the machine is answered "stale" and changes nothing. Example: the phone queued "down at 10:00", but the office already logged 09:00–11:00. An "up" with nothing open does nothing either.
4. **Queued reports send while the page is open:** on load, when the signal returns, and every 30 seconds. Background Sync (sending after the browser is closed) isn't used: it only works in Chrome and would duplicate the queue logic in the service worker. Opening any machine's page sends every pending report on that phone. A report rejected for a wrong PIN waits on the phone until someone retypes the PIN or discards it, and that machine's later reports wait behind it, so a "down" and its "up" always arrive in order.
5. **The page shows the customer's name** ("En obra con …") to anyone holding the label, as the build plan describes. It shows nothing about money.
6. **Contracts are attached automatically:** a new event gets the contract the machine was on when it stopped.
7. **Confirmation.** Only the owner (or, in Phase 5, the customer's WhatsApp reply) can confirm or dispute. Editing the times or reason of a confirmed or disputed event makes it pending again. Closing an open event doesn't; Phase 5 asks the customer about the close.
8. **Photos** are shrunk on the phone to 1600 px JPEG and stored in a private bucket. Only members of the org can see them, through short-lived links.
9. **Labels** are US Letter, six per page, with dashed cut lines. "Cambiar código QR" (owners) makes the old label stop working.

## Phase 6: WhatsApp

### Going live

1. In Meta Business Suite, create a WhatsApp Business Account with the yard's number, and a Meta app with the WhatsApp product.
2. In WhatsApp Manager, submit the 8 templates listed under Ajustes → WhatsApp (same names and text, category Utility, language Spanish `es`). The four downtime templates need two quick-reply buttons: **Confirmar** and **No estoy de acuerdo**.
3. Set on Vercel: `WHATSAPP_TOKEN` (a system user's permanent token), `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `CRON_SECRET` and `APP_URL`. See `apps/web/.env.example`.
4. Register the webhook `https://<app>/api/whatsapp` with the verify token, and subscribe to the `messages` field.
5. Once Meta approves the templates, turn WhatsApp on in Ajustes → WhatsApp and add the owners' numbers.

`apps/web/vercel.json` runs every job once a day for now, so the demo deploys on Vercel Hobby (see [DEPLOY.md](DEPLOY.md)). Going live needs the outbox every minute and the reminders hourly: switch to the live schedules in DEPLOY.md on Vercel Pro, or call the same URLs with the bearer token from Supabase `pg_cron` + `pg_net`.

### Decisions to confirm with Nestor

1. **One WhatsApp number for the app**, set in the environment. Messages name the rental business. Per-org numbers can come later if each yard wants to send from its own.
2. **Every downtime on a rented machine is put to the customer** if the customer has a WhatsApp number: when it opens, when it closes (with the total), and when someone corrects it. Only the newest unsent prompt for an event goes out. Customers are asked even when the policy doesn't require confirmation, so disputes still surface. Machines in the yard have no customer to ask.
3. **A reply counts only from the number the prompt went to, and only if the event still matches that message.** Answering an outdated message gets "ese mensaje ya no está vigente". A "Confirmar" on the opening message still counts after the event closes (closing isn't a change of facts, as in Phase 4).
4. **No reply** is a policy setting, decided by the policy the machine is billed under. The default waits 48 h, sends one reminder, then lists the event in the owner's digest. "Darlo por confirmado" confirms on silence instead.
5. **Disputes** alert the owners at once. Whatever the customer writes in the 24 h after disputing becomes their note on the event, shown in Atención and on the event page. The owner resolves it by correcting the event (the customer is asked again) or by setting the confirmation.
6. **Quiet hours.** Scheduled messages (reminders, alerts, the digest) only go out between 7:00 and 20:00 local time. The digest goes on the first run between 7:00 and 12:00 and is skipped when nothing needs attention. Downtime prompts and dispute alerts go out at any hour, because they answer something that just happened.
7. **Defaults** (constants in `apps/web/src/lib/reminders/plan.ts`): open downtime counts as long after 3 days; contracts ending within 3 days are flagged; overdue payments are reminded on the first day late, then weekly. What's owed on a run comes from the `billing_run_balances` view (see Phase 7).
8. **Maintenance overdue** alerts each owner once per service cycle, within the hour, and stays in every digest until a service is recorded. Due-soon only goes in the digest.
9. **Missing hour readings** means an hour-based contract (an hour rate in its own or a machine's policy) with no reading since the start of the calendar month.
10. **Times in messages use a 24-hour clock** ("12 oct, 14:30"). The dashboard's "2:30 p. m." would print "p. m.." before a template's period.

## Phase 7 decisions to confirm with Nestor

1. **Billing cadence** is set in Ajustes for the whole org (default: monthly) and can be changed on any contract. The options are monthly (calendar months), every two weeks (1st–15th and 16th to month end), weekly (Monday to Sunday), or once at the end of the contract (only once it has an end date). The new-contract form offers both, defaulting to the org's (a blank field keeps following the org if its defaults change later). Cadence isn't pricing: it isn't part of the frozen policy and can change after signing, but it never changes runs already made. The contract page's draft bill defaults to the next period not yet billed. Cobros → "Generar borradores pendientes" drafts every period that starts on or before the chosen date for each signed contract, so a contract that's behind gets one draft per missed period. Periods continue from the last day already billed, so a period billed by hand shifts the next one to start the day after it. Any period can still be saved by hand.
2. **One live run per contract per day.** Two runs that aren't void can't cover the same moment of the same contract, so nothing is billed twice. Only signed contracts (active or closed) are billed.
3. **Drafts stay live; issued runs are frozen.** A draft stores the engine's result and can be recalculated. "Emitir" recalculates first. If the data changed since the owner looked, the new result is saved and the owner is asked to review it again, so nothing unseen is issued. Issuing gives the run the org's next number (N.º 1, 2, 3…). An issued run never changes. If the data for its period changes later, its page shows what the total would be today. To correct it, void it with a reason; "calcular de nuevo" makes a new draft for the same period that keeps the voided run's adjustments.
4. **Adjustments are engine input.** A discount or charge is added to a draft, appears as "Ajuste: …" and is taxed like any other line (engine semantics #12). Adjustments can only change while the run is a draft.
5. **Payment terms** are a number of days from issuing to the due date (0 means due on issue), set in Ajustes (default 7) and changeable per contract, from 0 to 180. Issuing proposes that due date, and the owner can still pick another.
6. **What's owed.** A payment can name the run it pays or go to the contract's account. Payments that name a run pay that run first. Then account payments, plus anything paid beyond a run's total, pay the contract's runs oldest due date first. A voided run's payments go back to the account the same way. A contract's balance is everything issued minus everything paid; a negative balance shows as "saldo a favor". A payment larger than its run's balance is refused, with a hint to record it on the account instead. Payments recorded by mistake can be removed; the audit log keeps them.
7. **The PDF is a billing summary, not an invoice.** It says it isn't a DTE, since the official electronic invoice is issued outside the app. The CSV covers issued and voided runs whose period starts in the chosen dates. Amounts are plain decimals with a byte-order mark, so Excel reads them as numbers and opens the accents correctly.
8. **Only owners** create, issue and void runs, add adjustments and record payments (as RLS already required). Staff see Cobros read-only.
9. **No WhatsApp message on issuing yet.** It would need a new template approved by Meta. The overdue reminder from Phase 6 already reads the new balances.


## Phase 8: Agents

### Turning them on

1. Set `ANTHROPIC_API_KEY` on Vercel (and in `apps/web/.env.local` to try them locally; `npm run env:local` keeps it). Without it every agent stays quiet and the pages say so.
2. In Ajustes → Asistentes, an owner turns on the agents their plan includes. Each one is off until then, because each call costs money. The demo org (Flota) has all of them on.
3. Field reports and customer questions arrive through the WhatsApp webhook, so WhatsApp must be live (Phase 6). Staff need their WhatsApp number on their member profile; customers on their customer record.
4. Live, `/api/cron/agents` runs every minute (WhatsApp messages whose run didn't finish, and finished review batches) and `/api/cron/reviews` hourly (draft billing runs to review). The demo runs both once a day; see [DEPLOY.md](DEPLOY.md).
5. Set `ADMIN_EMAILS` to the emails that may open the [backoffice](#backoffice); `/admin/ia` there has the AI cost per org and month, every org.

Try it locally: the demo org runs every agent; Miguel's number is `+50370008888` and El Roble's is `+50370000001`. POST a signed text message from either number to `/api/whatsapp` (as in Phase 6). With a key set, the agent answers within seconds; the reply shows in the dev server log (dry run) and the draft in Atención.

Before turning an agent on for a customer org, run its eval set with real anonymized messages added: `npm run eval -w @bitacora/agents` ([packages/agents/README.md](packages/agents/README.md)). The bar is 90 % of cases per agent.

### Decisions to confirm with Nestor

1. **Which plan has which agent** comes from Phase 2's plans table: Pro has the field reporter and the billing reviewer; Flota and Custom have all seven. Policy setup and the import assistant help with onboarding; they could go in every plan.
2. **The monthly token cap** counts everything a call processes (input, output, cache writes) with cache reads at a tenth, in the org's calendar month. When it's reached every agent pauses until the 1st: WhatsApp senders get a short "we'll get back to you" and a customer's question becomes a handoff to the owner. The Phase 5 photo check is metered (it shows in the cost) but doesn't count toward the cap, since every plan has it.
3. **Who a WhatsApp message goes to.** A member's number goes to the field reporter, a customer's to the customer assistant; unknown numbers are only recorded, as before. A number known to several orgs belongs to the one that messaged it last, else the one with its newest active contract. Owners asking questions use the copilot in the dashboard; over WhatsApp they're treated as field staff.
4. **Field reports are proposals.** Nothing is recorded until the owner taps Aplicar in Atención (staff see them there too). The event or reading keeps WhatsApp as its source and the sender as the reporter. Applying it as is, then editing the event, is the way to correct a detail. A reading sent with a photo keeps the photo, and the photo check runs on it when it's on for the org.
5. **Voice notes** get a reply asking for text: they need a speech-to-text step first (build plan), not in this version.
6. **The customer assistant replies directly** (within WhatsApp's 24-hour window, since the customer wrote first), only about that customer's contracts, bills and downtime. Anything else (extensions, quotes, discounts, payment arrangements, bank details, complaints) becomes a handoff: the owners get an immediate WhatsApp alert through the already-approved owner alert template, and it waits in Atención with a button to answer from their WhatsApp.
7. **Collection reminders are sent by the owner** from their own WhatsApp (a "Abrir en WhatsApp" link with the text ready): a business-initiated free-text message would need a Meta template for every wording. Payment plans are off until the owner sets a maximum of 2 or more installments in Ajustes → Asistentes; plans outside the limits are dropped by code, not trusted from the model.
8. **The billing reviewer is advisory.** Draft runs get a review for their current numbers within the hour (Message Batches, half price), or right away from the run's page. It never blocks issuing, and a recalculated draft is reviewed again.
9. **The morning digest** is rewritten by the copilot as one short paragraph, most urgent first, when the org runs it; if that fails, the usual list goes out. A machine that stopped for a repair or parts 3 or more times in 30 days is added to the digest.
10. **Conversations.** A WhatsApp thread continues if the last message was within 12 hours, and past 24 messages it's replaced by a summary. Transcripts (with customers' words) are visible to owners only, in Ajustes → Asistentes; every tool call is also in the audit log.
11. **Prices** for the cost figures are in `packages/agents/src/pricing.ts` (Haiku 5.5 $0.10/$0.50, Sonnet 5.5 $2/$10 per million tokens, Oct 2026), stored with each call so later price changes don't rewrite history.
