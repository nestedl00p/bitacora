# Bitácora

Multi-tenant billing for small heavy-machinery rental yards, with field downtime reporting. The spec is [docs/build-plan.md](docs/build-plan.md).

## Status

- [x] **Phase 1 — Billing engine** (`packages/billing`): schema, 4 presets, 10-step pipeline, golden fixtures, property tests. Semantics that need sign-off are listed in [packages/billing/README.md](packages/billing/README.md#semantics-decided-while-building-confirm-with-nestor).
- [x] **Phase 2 — Foundation**: Supabase schema with RLS on every table, audit log, immutability and plan-limit triggers, seed with two orgs, pgTAP + API isolation tests (`supabase/`, `packages/db`), and a Next.js 16 app with login, org creation and the dashboard shell (`apps/web`).
- [ ] Phase 3 — Fleet, customers, contracts, policies
- [ ] Phase 4 — Downtime reporting (QR PWA)
- [ ] Phase 5 — WhatsApp and reminders
- [ ] Phase 6 — Billing runs and payments
- [ ] Phase 7 — Agents

## Layout

```
apps/web              Next.js 16 (App Router), Spanish UI via next-intl, Supabase auth via @supabase/ssr
packages/billing      Pure billing engine (no database)
packages/db           Generated Supabase types + API-level isolation tests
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
npm test              # billing engine
npm run test:db       # pgTAP + API isolation tests (local stack must be running)
npm run typecheck
```

After a schema change, regenerate types with `npm run db:types`.
