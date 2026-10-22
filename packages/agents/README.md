# @bitacora/agents

The agents from the build plan's Phase 8, and the runtime they share. Agents read, draft and propose; the billing engine calculates; a person applies anything that touches money. This package has no database: the app gives each run a **host** (budget, metering, audit log, drafts) and a **data port** (what the agent's tools may read, already scoped to one org). `apps/web/src/lib/agents` implements both over Supabase.

## Runtime

`runAgent` is one tool-use loop for every agent (a manual loop rather than the SDK's tool runner, because these checks live around each call):

- **Before every model call** the host's `budget()` says whether the org may spend: the agent must be in the plan (`plans.agents`), turned on by an owner (`orgs.agents_enabled`), and the month's tokens under the plan's cap (`plans.monthly_ai_tokens`). Otherwise the run stops with `capped`.
- **After every model call** the usage is metered (`agent_usage`), priced when it's made (`src/pricing.ts`).
- **Every tool call** is validated against its Zod schema (bad input goes back to the model to fix), run, and written to the audit log as `agent:<name>` with what triggered the run.
- **Tool calls per run** are capped (`maxToolCalls`); past it the model gets one turn to answer with what it has.
- A tool call cut off at `max_tokens` is never run, refusals end the run, and the transcript it returns is always valid to resend.
- Tools only read through their data port and write through `ctx.draft()`: a pending `agent_drafts` row. No tool gets a database client or the service role.
- Sonnet calls ask for the server-side refusal fallback (`fallbacks: "default"`).

`runStructured` is the same budget and metering for the agents that answer in one call with a structured result. `compactHistory` replaces a WhatsApp thread longer than 24 messages with a Haiku summary.

## Agents

| Agent | Model | Where | What it writes (always pending) |
| --- | --- | --- | --- |
| Policy setup (`policy_setup`) | Sonnet 5.5 | New policy page | A policy config, validated by the engine's schema and previewed by the engine; opens in the editor |
| Field reporter (`field_reporter`) | Haiku 5.5 | WhatsApp, from members | Downtime start/end or an hour-meter reading (with the photo and its check) |
| Customer assistant (`customer_assistant`) | Sonnet 5.5 | WhatsApp, from customers | Answers from read-only tools scoped to that customer; a handoff to the owner for anything else |
| Excel import (`excel_import`) | Sonnet 5.5 | Importer | A column mapping, date order and flagged rows the importer pre-fills |
| Billing reviewer (`billing_reviewer`) | Haiku 5.5, Batch API | Draft billing runs | Advisory notes on the run |
| Collections (`collections`) | Haiku 5.5 | Cobros | A reminder message, and a payment plan only within the owner's limits |
| Owner copilot (`owner_copilot`) | Sonnet 5.5 for questions, Haiku 5.5 for the digest | Dashboard; morning digest | Nothing: read-only answers, the digest summary, repeat-breakdown alerts |

Prompts are in Spanish and every customer-facing word is Spanish; code and comments are English.

```bash
npm test            # runtime, tools, pricing, eval-set sanity (no API calls)
npm run typecheck
```

## Eval sets

Each agent has an eval set that runs the real prompt, tools and model against a fixture yard (`eval/fixtures.ts`: seven machines, three customers, Wednesday 21 Oct 2026 at 10:20 in El Salvador) and is graded by code: the drafts it wrote (machine, times, reason, hours), the numbers in its answers, a handoff when it can't answer, nothing about other customers.

| Set | Cases | Checks |
| --- | --- | --- |
| `field_reporter` | 50 | Exactly the expected drafts: machine, local start/end, reason, reading kind and hours; questions back when it's ambiguous; nothing for greetings, questions, future plans or prompt injection |
| `customer_assistant` | 15 | Balances and due dates from the tools; handoffs for extensions, discounts, quotes, bank details, a person; other customers never mentioned |
| `policy_setup` | 12 | The proposed config: rates, cascade, weekdays, credited reasons, grace mode, rounding, extras, tax; a question instead of a proposal for a vague description |
| `excel_import` | 8 | Column mapping, date order, calendar grids spotted, totals and inverted dates flagged |
| `billing_reviewer` | 8 | "ok" on clean runs; "check" with the right finding for disputed downtime, missing readings, jumps, big credits, engine warnings |
| `collections` | 6 | Amounts and bill numbers in the message; plans only when allowed and within limits |
| `owner_copilot` | 12 | Answers with the right figures (hours of downtime, payments in a month, balances) and pointing to the right screen for writes |
| `owner_digest` | 4 | A summary that fits the WhatsApp template and keeps names and amounts |

```bash
npm run eval -w @bitacora/agents                                   # everything, about $2
npm run eval -w @bitacora/agents -- --agent field_reporter --limit 10
```

It needs an Anthropic API key (`ANTHROPIC_API_KEY` or an `ant auth login` profile). Options: `--agent a,b`, `--limit N`, `--concurrency N` (default 4). It prints each failure with the answer, PASS/FAIL per agent against the bar (**90 % of cases**), and the cost; details go to `eval/results/` (gitignored).

When a real message gets handled wrong, add it to the set (anonymized) before changing the prompt.
