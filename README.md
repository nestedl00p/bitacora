# Bitácora

Multi-tenant billing for small heavy-machinery rental yards, with field downtime reporting. The spec is [docs/build-plan.md](docs/build-plan.md).

## Status

- [x] **Phase 1 — Billing engine** (`packages/billing`): schema, 4 presets, 10-step pipeline, golden fixtures, property tests. Semantics that need sign-off are listed in [packages/billing/README.md](packages/billing/README.md#semantics-decided-while-building-confirm-with-nestor).
- [x] **Phase 2 — Foundation**: Supabase schema with RLS on every table, audit log, immutability and plan-limit triggers, seed with two orgs, pgTAP + API isolation tests (`supabase/`, `packages/db`), and a Next.js 16 app with login, org creation and the dashboard shell (`apps/web`).
- [ ] **Phase 3 — Fleet, customers, contracts, policies** (built; acceptance waits on the real Excel file): machines, categories and customers screens; policy editor with presets and a live engine preview (every save is a new version); contracts with policy snapshots frozen at signing, machine swaps, returns, extras and a draft bill for any period; spreadsheet importer (.xlsx/.csv, column mapping, row-level preview, all-or-nothing, safe to re-run). Decisions to confirm are [below](#phase-3-decisions-to-confirm-with-nestor).
- [ ] Phase 4 — Downtime reporting (QR PWA)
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
npm run env:local     # write apps/web/.env.local from the local stack
npm run dev           # http://localhost:3000
```

Tests:

```bash
npm test              # billing engine + web unit tests (importer, parsing)
npm run test:db       # pgTAP + API tests (local stack must be running)
npm run typecheck
```

After a schema change, regenerate types with `npm run db:types`.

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
