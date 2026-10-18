# Bitácora

Multi-tenant billing for small heavy-machinery rental yards, with field downtime reporting. The spec is [docs/build-plan.md](docs/build-plan.md).

## Status

- [x] **Phase 1 — Billing engine** (`packages/billing`): schema, 4 presets, 10-step pipeline, golden fixtures, property tests. Semantics that need sign-off are listed in [packages/billing/README.md](packages/billing/README.md#semantics-decided-while-building-confirm-with-nestor).
- [x] **Phase 2 — Foundation**: Supabase schema with RLS on every table, audit log, immutability and plan-limit triggers, seed with two orgs, pgTAP + API isolation tests (`supabase/`, `packages/db`), and a Next.js 16 app with login, org creation and the dashboard shell (`apps/web`).
- [ ] **Phase 3 — Fleet, customers, contracts, policies** (built; acceptance waits on the real Excel file): machines, categories and customers screens; policy editor with presets and a live engine preview (every save is a new version); contracts with policy snapshots frozen at signing, machine swaps, returns, extras and a draft bill for any period; spreadsheet importer (.xlsx/.csv, column mapping, row-level preview, all-or-nothing, safe to re-run). Decisions to confirm are [below](#phase-3-decisions-to-confirm-with-nestor).
- [x] **Phase 4 — Downtime reporting**: a printable PDF sheet of QR labels (or one label per machine), and a no-login page at `/m/{qr_token}` with two big buttons. Staff report with their own PIN (set in Ajustes); PINs are hashed outside the API schema and rate limited by label and by IP. Reports go into an offline queue (IndexedDB) and a service worker keeps the page openable without signal. Each report keeps the phone's time and the time it reached the server, and resending one is harmless. The dashboard opens, closes, edits and deletes events, with change history from the audit log. Events on a machine can't overlap, and staff can't confirm downtime for the customer. Decisions to confirm are [below](#phase-4-decisions-to-confirm-with-nestor).
- [ ] **Phase 5 — Daily readings and maintenance** (built; acceptance waits on the cousin's real dashboard photos for the photo-reader accuracy test): shift-start/end hour-meter readings with a photo from the QR page (offline included), reading flags, `packages/maintenance` (250 h schedules, due-soon/overdue, missing shifts), Mantenimiento screen, service recording, and the Claude photo check behind a per-org setting.
- [ ] **Phase 6 — WhatsApp and reminders** (built and tested in dry-run mode; live sending waits on a WhatsApp Business number and Meta's approval of the templates): an outbox every message goes through, a sender job for the Meta Cloud API with retries, and a signed webhook. When downtime opens, closes or is corrected, the customer is asked to confirm with a button. A dispute alerts the owner at once and keeps what the customer wrote. An hourly reminders job sends unanswered-downtime reminders (or auto-confirms, per policy), overdue-payment and contract-ending messages, and maintenance-overdue alerts, plus the owners' 7:00 digest. Set it up in Ajustes → WhatsApp. Setup and decisions to confirm are [below](#phase-6-whatsapp).
- [ ] Phase 7 — Billing runs and payments
- [ ] Phase 8 — Agents

## Layout

```
apps/web              Next.js 16 (App Router), Spanish UI via next-intl, Supabase auth via @supabase/ssr
  src/lib/whatsapp    Message templates, Meta sender, webhook parsing, outbox drain
  src/lib/reminders   The hourly reminders job (pure planner + loader)
packages/billing      Pure billing engine (no database)
packages/maintenance  Pure service-due math and reading checks
packages/db           Generated Supabase types, the rows → engine input loader, API-level tests
supabase/migrations   Schema, RLS, triggers
supabase/seed.sql     Two demo orgs (logins and password are in the file header)
supabase/tests        pgTAP tests
```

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
npm test              # billing engine + web unit tests (importer, parsing)
npm run test:db       # pgTAP + API tests (local stack must be running)
npm run typecheck
```

After a schema change, regenerate types with `npm run db:types`.

### QR reporter

Seeded PINs: Carlos 1470, Mario 2580. Each machine page has its QR code, a "open reporter" link and a label PDF. To scan a label with a phone, set `APP_URL` in `apps/web/.env.local` to an address the phone can reach (for example `http://192.168.1.10:3000`). Over plain http on a LAN the offline queue still works, but browsers only run the service worker on https or localhost, so the page won't open without signal there.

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
8. **Draft bill period** defaults to the current calendar month, clipped to the contract (for a past or future contract, its last or first month). Any range can be picked. Nothing is saved until billing runs exist (Phase 6).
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

`apps/web/vercel.json` runs the outbox every minute and the reminders hourly. That needs Vercel Pro, since Hobby only runs cron jobs once a day. Supabase `pg_cron` + `pg_net` calling the same two URLs with the bearer token works too.

### Decisions to confirm with Nestor

1. **One WhatsApp number for the app**, set in the environment. Messages name the rental business. Per-org numbers can come later if each yard wants to send from its own.
2. **Every downtime on a rented machine is put to the customer** if the customer has a WhatsApp number: when it opens, when it closes (with the total), and when someone corrects it. Only the newest unsent prompt for an event goes out. Customers are asked even when the policy doesn't require confirmation, so disputes still surface. Machines in the yard have no customer to ask.
3. **A reply counts only from the number the prompt went to, and only if the event still matches that message.** Answering an outdated message gets "ese mensaje ya no está vigente". A "Confirmar" on the opening message still counts after the event closes (closing isn't a change of facts, as in Phase 4).
4. **No reply** is a policy setting, decided by the policy the machine is billed under. The default waits 48 h, sends one reminder, then lists the event in the owner's digest. "Darlo por confirmado" confirms on silence instead.
5. **Disputes** alert the owners at once. Whatever the customer writes in the 24 h after disputing becomes their note on the event, shown in Atención and on the event page. The owner resolves it by correcting the event (the customer is asked again) or by setting the confirmation.
6. **Quiet hours.** Scheduled messages (reminders, alerts, the digest) only go out between 7:00 and 20:00 local time. The digest goes on the first run between 7:00 and 12:00 and is skipped when nothing needs attention. Downtime prompts and dispute alerts go out at any hour, because they answer something that just happened.
7. **Defaults** (constants in `apps/web/src/lib/reminders/plan.ts`): open downtime counts as long after 3 days; contracts ending within 3 days are flagged; overdue payments are reminded on the first day late, then weekly. The balance owed is the run's total minus payments recorded against it (Phase 7 settles how adjustments enter the total).
8. **Maintenance overdue** alerts each owner once per service cycle, within the hour, and stays in every digest until a service is recorded. Due-soon only goes in the digest.
9. **Missing hour readings** means an hour-based contract (an hour rate in its own or a machine's policy) with no reading since the start of the calendar month. Billing periods arrive in Phase 7.
10. **Times in messages use a 24-hour clock** ("12 oct, 14:30"). The dashboard's "2:30 p. m." would print "p. m.." before a template's period.
