# Bitácora

Multi-tenant billing for small heavy-machinery rental yards, with field downtime reporting. The spec is [docs/build-plan.md](docs/build-plan.md).

## Status

- [x] **Phase 1 — Billing engine** (`packages/billing`): schema, 4 presets, 10-step pipeline, golden fixtures, property tests. Semantics that need sign-off are listed in [packages/billing/README.md](packages/billing/README.md#semantics-decided-while-building-confirm-with-nestor).
- [x] **Phase 2 — Foundation**: Supabase schema with RLS on every table, audit log, immutability and plan-limit triggers, seed with two orgs, pgTAP + API isolation tests (`supabase/`, `packages/db`), and a Next.js 16 app with login, org creation and the dashboard shell (`apps/web`).
- [ ] **Phase 3 — Fleet, customers, contracts, policies** (built; acceptance waits on the real Excel file): machines, categories and customers screens; policy editor with presets and a live engine preview (every save is a new version); contracts with policy snapshots frozen at signing, machine swaps, returns, extras and a draft bill for any period; spreadsheet importer (.xlsx/.csv, column mapping, row-level preview, all-or-nothing, safe to re-run). Decisions to confirm are [below](#phase-3-decisions-to-confirm-with-nestor).
- [x] **Phase 4 — Downtime reporting**: a printable PDF sheet of QR labels (or one label per machine), and a no-login page at `/m/{qr_token}` with two big buttons. Staff report with their own PIN (set in Ajustes); PINs are hashed outside the API schema and rate limited by label and by IP. Reports go into an offline queue (IndexedDB) and a service worker keeps the page openable without signal. Each report keeps the phone's time and the time it reached the server, and resending one is harmless. The dashboard opens, closes, edits and deletes events, with change history from the audit log. Events on a machine can't overlap, and staff can't confirm downtime for the customer. Decisions to confirm are [below](#phase-4-decisions-to-confirm-with-nestor).
- [ ] Phase 5 — WhatsApp and reminders
- [ ] Phase 6 — Billing runs and payments
- [ ] Phase 7 — Agents

## Layout

```
apps/web              Next.js 16 (App Router), Spanish UI via next-intl, Supabase auth via @supabase/ssr
packages/billing      Pure billing engine (no database)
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
