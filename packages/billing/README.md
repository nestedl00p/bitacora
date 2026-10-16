# @bitacora/billing

Pure, deterministic billing engine for Bitácora: `calculate(input) → BillingResult`. It has no database, network or clock access. Money is integer cents (USD), and time is handled explicitly in the org's time zone.

```ts
import { calculate, presetPolicy, localPeriod } from "@bitacora/billing";

const result = calculate({
  contractId: "c1",
  policy: presetPolicy("mejor_tarifa", { day: 15_000, week: 75_000, month: 240_000 }),
  machines: [{ machineId: "m1", name: "Retro 3", onRentAt: "2026-10-05T08:00:00-06:00", offRentAt: null }],
  downtime: [/* events */],
  period: localPeriod("2026-10-01", "2026-10-31", "America/El_Salvador"),
  timezone: "America/El_Salvador",
  holidays: ["2026-11-02"],
});
```

```bash
npm test            # unit + golden fixtures + property tests
npm run typecheck
```

## Layout

| File | Pipeline step |
| --- | --- |
| `src/schema.ts` | Zod schemas for policy, input and output types (shared with UI/API later) |
| `src/calendar.ts` | 1. resolve the period · 2. billable calendar |
| `src/downtime.ts` | 3. downtime assessment (grace, reason codes, confirmation) |
| `src/rounding.ts` | 4. rounding |
| `src/pricing.ts` | 5. tier pricing and best-rate cascade |
| `src/usage.ts` | 6. hour-meter usage and overtime allowance |
| `src/engine.ts` | Orchestration, 7. minimum, 8. extras, 9. adjustments, 10. tax; all explanations |
| `src/presets.ts` | The four v1 presets |
| `test/golden/*.json` | Golden fixtures (input and full output). Review diffs to these by hand; update with `npx vitest run -u` only when a change is intended. |

## Semantics decided while building (confirm with Nestor)

The build plan left these open. Each choice either comes from a policy knob or is noted here for review.

1. **What a "day" is.** Billable time is the on-rent time that falls on billable local days, where each local day counts as 1440 "day-minutes" (so DST days never bill as 23 or 25 h). For example, Mon 08:00 → Wed 17:00 is 2.375 days, which `half_day_up` rounds to 2.5. The alternative, counting each calendar day touched as one day, is not implemented.
2. **Week and month lengths are in billable days.** With Mon–Sat billing a week is 6 billable days, and a `28days` month is 4 weeks (24 billable days). For a `calendar` month, the length is the number of billable days in the calendar month where the billed time starts.
3. **Best rate means the cheapest combination.** With the cascade on, the engine fills months, then weeks, then days. Each remainder is capped at one unit of the tier above, and a tier is never used if skipping it is cheaper. With the cascade off, it fills greedily without caps. A policy with only an hour rate bills **hour-meter** usage. Otherwise the hour rate is a tier for elapsed time and the base for overtime.
4. **Grace period.** There is a new knob, `downtime.graceMode`. `threshold` (the default) means an event of ≤ grace hours gets no credit, and a longer event is credited in full. `deductible` means the first grace hours of every event are never credited. The grace check uses the event's full duration, so an event spanning two periods is treated the same way in both.
5. **Downtime status.** Disputed events are never credited, and the owner gets a warning. Pending events are not credited when `requireCustomerConfirmation` is on. A reason code that is in neither list gets no credit and a warning. Open events are credited up to the end of the period, with a warning.
6. **How credit is shown.** Rental lines show the gross time. Credit appears as one negative `downtime_credit` line per machine that lists the events, worth exactly the credited time. If the policy's rounding absorbs a credit, a zero-amount `downtime_info` line says so. Non-credited and under-grace events also get zero-amount info lines, so the customer can see why. Credit can never raise a bill: the credited time is charged at the cheapest price for any time between net and gross, with a `CREDIT_PRICE_LIMITED` warning when that differs (it only happens with the cascade off, where greedy pricing can make 1 day + 23 h cost more than 2 days).
7. **Minimum charge.** It applies only in the period where the rental starts, and it is measured against gross time. Downtime credit is then subtracted from the minimum-adjusted amount. For hourly policies, a minimum in days needs `usage.hoursPerDay`.
8. **Overtime.** The allowance comes from the tiers actually billed after credits (for example, 2 weeks + 3 days → 2×40 + 3×8 h). The overtime rate is the hour rate, or else the day rate ÷ hours per day, times the multiplier, rounded to the cent. Note that the preset's 40 h/week is less than 6 days × 8 h.
9. **Machine swaps.** `contract_machines` rows that share a `slot` are priced as one continuous rental, so a swap does not reset the cascade. **This needs a `slot` column in Phase 2.**
10. **Extras.** `per_day` extras use the machine's billed days after credits. `flat` and `per_unit` extras with an `at` instant are billed only in that period. **The `extras` table needs a `charged_at` column in Phase 2.**
11. **Policy resolution.** Contract rate overrides come first, then the machine's own policy snapshot (its category policy), then the contract policy. Tax and the extras catalog always come from the contract policy.
12. **Rounding money.** Amounts are rounded half away from zero, once per line. With tax excluded, tax = round(lines × rate). With tax included, subtotal = round(lines ÷ (1 + rate)), and tax is the remainder. Adjustments are taxed. A negative total is set to $0 with a warning.
