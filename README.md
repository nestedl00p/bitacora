# Bitácora

Multi-tenant billing for small heavy-machinery rental yards, with field downtime reporting. The spec is [docs/build-plan.md](docs/build-plan.md).

## Status

- [x] **Phase 1 — Billing engine** (`packages/billing`): schema, 4 presets, 10-step pipeline, golden fixtures, property tests. Semantics that need sign-off are listed in [packages/billing/README.md](packages/billing/README.md#semantics-decided-while-building-confirm-with-nestor).
- [ ] Phase 2 — Foundation (Next.js, Supabase, auth, RLS)
- [ ] Phase 3 — Fleet, customers, contracts, policies
- [ ] Phase 4 — Downtime reporting (QR PWA)
- [ ] Phase 5 — WhatsApp and reminders
- [ ] Phase 6 — Billing runs and payments
- [ ] Phase 7 — Agents

```bash
npm install
npm test
```
