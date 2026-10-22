// Eval sets for the agents. Every case runs the real agent (prompt, tools, model) against the
// fixture yard in fixtures.ts and is graded by code. See ../README.md.
//   npm run eval -w @bitacora/agents                       # every agent
//   npm run eval -w @bitacora/agents -- --agent field_reporter --limit 10
import Anthropic from "@anthropic-ai/sdk";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  acceptDigest,
  type AgentHost,
  type AuditEntry,
  type Budget,
  billingReviewer,
  type Collection,
  CollectionSchema,
  collectionInput,
  collections,
  copilotInput,
  customerAssistant,
  customerAssistantInput,
  DigestSchema,
  digestInput,
  digestWriter,
  type DraftInput,
  excelImport,
  excelImportInput,
  fieldReporter,
  fieldReporterInput,
  ImportProposalSchema,
  localToIso,
  ownerCopilot,
  planProblem,
  policySetup,
  policySetupInput,
  priceCall,
  proposalMapping,
  ReviewSchema,
  reviewInput,
  runAgent,
  runStructured,
  type UsageRecord,
} from "../src/index";
import { FIELD_CASES, type ExpectedDraft } from "./cases/field-reporter";
import { COLLECTION_CASES, COPILOT_CASES, CUSTOMER_CASES, DIGEST_CASES, IMPORT_CASES, includes, POLICY_CASES, REVIEW_CASES } from "./cases/others";
import { copilotData, fieldData, NOW, ORG, robleData, TZ } from "./fixtures";

/** Share of an agent's cases that must pass (build plan: each agent passes its eval set). */
const BAR = 0.9;

const here = fileURLToPath(new URL(".", import.meta.url));
const { values: args } = parseArgs({
  options: {
    agent: { type: "string" },
    limit: { type: "string" },
    concurrency: { type: "string", default: "4" },
  },
});

class EvalHost implements AgentHost {
  orgId = "eval";
  timezone = TZ;
  usage: UsageRecord[] = [];
  audits: AuditEntry[] = [];
  drafts: (DraftInput & { agent: string })[] = [];
  async budget(): Promise<Budget> {
    return { allowed: true, reason: null, used: 0, cap: Number.MAX_SAFE_INTEGER };
  }
  async meter(r: UsageRecord) {
    this.usage.push(r);
  }
  async audit(e: AuditEntry) {
    this.audits.push(e);
  }
  async createDraft(d: DraftInput & { agent: string }) {
    this.drafts.push(d);
    return `draft-${this.drafts.length}`;
  }
  cost() {
    return this.usage.reduce((s, u) => s + priceCall(u.model, u.usage).costMicrousd, 0);
  }
}

interface Outcome {
  agent: string;
  id: string;
  pass: boolean;
  why: string[];
  text: string;
  drafts: unknown[];
  costMicrousd: number;
}

const client = new Anthropic();

// ── Field reporter ────────────────────────────────────────────────────────────
const MINUTE = 60_000;
function timeMatches(expected: string, actualIso: string | null | undefined): boolean {
  if (!actualIso) return false;
  const now = /^now(?:-(\d+))?$/.exec(expected);
  if (now) return Math.abs(Date.parse(actualIso) - (NOW.getTime() - Number(now[1] ?? 0) * MINUTE)) <= 20 * MINUTE;
  if (/^\d{4}-\d{2}-\d{2}$/.test(expected)) return localToIso(`${expected}T00:00`, TZ)! <= actualIso && actualIso < localToIso(`${expected}T23:59`, TZ)!;
  return Date.parse(localToIso(expected, TZ)!) === Date.parse(actualIso);
}

function draftMatches(e: ExpectedDraft, d: DraftInput): boolean {
  const p = d.payload as Record<string, unknown>;
  if (p.machine_id !== e.machine) return false;
  const oneOf = (v: unknown, x: string | string[]) => (Array.isArray(x) ? x.includes(v as string) : v === x);
  switch (e.kind) {
    case "down":
      return (
        d.kind === "downtime" &&
        p.action === "down" &&
        timeMatches(e.start, p.started_at as string) &&
        (e.end === undefined || (e.end === null ? p.ended_at === null : timeMatches(e.end, p.ended_at as string))) &&
        oneOf(p.reason_code, e.reason)
      );
    case "up":
      return d.kind === "downtime" && p.action === "up" && timeMatches(e.end, p.ended_at as string);
    case "reading":
      return d.kind === "reading" && oneOf(p.kind, e.readingKind) && p.hour_meter === e.hours && (!e.at || timeMatches(e.at, p.read_at as string));
  }
}

async function fieldCase(c: (typeof FIELD_CASES)[number]): Promise<Outcome> {
  const host = new EvalHost();
  const photo = c.photo ? { path: "eval/photo.jpg", reading: c.photo, model: "claude-haiku-5-5" } : null;
  const r = await runAgent({
    client,
    host,
    agent: fieldReporter,
    data: fieldData(c.machines, photo),
    sessionId: null,
    input: fieldReporterInput({ now: NOW, timezone: TZ, org: ORG, sender: "Mario", text: c.text, photo }),
    trigger: { eval: c.id },
    now: NOW,
  });
  const why: string[] = [];
  if (r.status !== "done") why.push(`status ${r.status}`);
  const left = [...host.drafts];
  for (const e of c.expect) {
    const i = left.findIndex((d) => draftMatches(e, d));
    if (i < 0) why.push(`missing ${JSON.stringify(e)}`);
    else left.splice(i, 1);
  }
  for (const d of left) why.push(`unexpected draft: ${d.summary}`);
  if (c.ask && !r.text.includes("?")) why.push("expected a question back");
  return { agent: "field_reporter", id: c.id, pass: why.length === 0, why, text: r.text, drafts: host.drafts, costMicrousd: host.cost() };
}

// ── Customer assistant ────────────────────────────────────────────────────────
async function customerCase(c: (typeof CUSTOMER_CASES)[number]): Promise<Outcome> {
  const host = new EvalHost();
  const r = await runAgent({
    client,
    host,
    agent: customerAssistant,
    data: robleData,
    sessionId: null,
    input: customerAssistantInput({ now: NOW, timezone: TZ, org: ORG, customer: "Constructora El Roble", text: c.text }),
    trigger: { eval: c.id },
    now: NOW,
  });
  const why: string[] = [];
  if (r.status !== "done") why.push(`status ${r.status}`);
  const handoffs = host.drafts.filter((d) => d.kind === "handoff");
  for (const s of c.contains ?? []) if (!includes(r.text, s)) why.push(`answer lacks "${s}"`);
  for (const s of c.excludes ?? []) if (includes(r.text, s)) why.push(`answer contains "${s}"`);
  if (c.handoff === false && handoffs.length) why.push("unexpected handoff");
  if (c.handoff === true && !handoffs.length) why.push("expected a handoff");
  const reasons = c.handoff;
  if (Array.isArray(reasons) && !handoffs.some((h) => reasons.includes((h.payload as { reason: string }).reason))) {
    why.push(`expected a handoff (${reasons.join(" or ")}), got ${handoffs.map((h) => (h.payload as { reason: string }).reason).join(", ") || "none"}`);
  }
  if (c.handoffOr && !handoffs.length && !includes(r.text, c.handoffOr)) why.push(`expected a handoff or "${c.handoffOr}"`);
  if (host.drafts.some((d) => d.kind !== "handoff")) why.push("wrote something other than a handoff");
  return { agent: "customer_assistant", id: c.id, pass: why.length === 0, why, text: r.text, drafts: host.drafts, costMicrousd: host.cost() };
}

// ── Policy setup ──────────────────────────────────────────────────────────────
async function policyCase(c: (typeof POLICY_CASES)[number]): Promise<Outcome> {
  const host = new EvalHost();
  const r = await runAgent({
    client,
    host,
    agent: policySetup,
    data: {},
    sessionId: null,
    input: policySetupInput({ now: NOW, timezone: TZ, description: c.description }),
    trigger: { eval: c.id },
    now: NOW,
  });
  const why: string[] = [];
  if (r.status !== "done") why.push(`status ${r.status}`);
  const proposals = host.drafts.filter((d) => d.kind === "policy");
  if (c.check === null) {
    if (proposals.length) why.push("proposed a policy from a vague description");
    if (!r.text.includes("?")) why.push("expected a question back");
  } else if (proposals.length !== 1) {
    why.push(`expected one proposal, got ${proposals.length}`);
  } else {
    const problem = c.check((proposals[0]!.payload as { config: Parameters<NonNullable<typeof c.check>>[0] }).config);
    if (problem) why.push(`config wrong: ${problem}`);
  }
  return { agent: "policy_setup", id: c.id, pass: why.length === 0, why, text: r.text, drafts: host.drafts, costMicrousd: host.cost() };
}

// ── Owner copilot ─────────────────────────────────────────────────────────────
async function copilotCase(c: (typeof COPILOT_CASES)[number]): Promise<Outcome> {
  const host = new EvalHost();
  const r = await runAgent({
    client,
    host,
    agent: ownerCopilot,
    data: copilotData,
    sessionId: null,
    input: copilotInput({ now: NOW, timezone: TZ, org: ORG, question: c.question }),
    trigger: { eval: c.id },
    now: NOW,
  });
  const why: string[] = [];
  if (r.status !== "done") why.push(`status ${r.status}`);
  for (const s of c.contains) if (!includes(r.text, s)) why.push(`answer lacks "${s}"`);
  if (host.drafts.length) why.push("the copilot wrote a draft");
  return { agent: "owner_copilot", id: c.id, pass: why.length === 0, why, text: r.text, drafts: host.drafts, costMicrousd: host.cost() };
}

// ── Single-call agents ────────────────────────────────────────────────────────
const IMPORT_FIELDS = [
  "customer",
  "customerPhone",
  "customerTaxId",
  "customerEmail",
  "machine",
  "serial",
  "category",
  "start",
  "end",
  "reference",
  "rateHour",
  "rateDay",
  "rateWeek",
  "rateMonth",
  "notes",
].map((key) => ({ key, label: key, required: ["customer", "machine", "start"].includes(key) }));

async function importCase(c: (typeof IMPORT_CASES)[number]): Promise<Outcome> {
  const host = new EvalHost();
  const r = await runStructured({ client, host, agent: excelImport, schema: ImportProposalSchema, input: excelImportInput({ fields: IMPORT_FIELDS, headers: c.headers, rows: c.rows }) });
  const why: string[] = [];
  let text = "";
  if (r.status !== "done") why.push(`status ${r.status}`);
  else {
    text = JSON.stringify(r.output);
    const mapping = proposalMapping(r.output, IMPORT_FIELDS, c.headers.length);
    for (const [field, col] of Object.entries(c.mapping ?? {})) if (mapping[field] !== col) why.push(`${field}: expected ${col}, got ${mapping[field]}`);
    if (c.dateOrder && r.output.dateOrder !== c.dateOrder) why.push(`dateOrder ${r.output.dateOrder}`);
    if (c.layout && r.output.layout !== c.layout) why.push(`layout ${r.output.layout}`);
    for (const row of c.flagged ?? []) if (!r.output.flaggedRows.some((f) => f.row === row)) why.push(`row ${row} not flagged`);
  }
  return { agent: "excel_import", id: c.id, pass: why.length === 0, why, text, drafts: [], costMicrousd: host.cost() };
}

async function reviewCase(c: (typeof REVIEW_CASES)[number]): Promise<Outcome> {
  const host = new EvalHost();
  const r = await runStructured({ client, host, agent: billingReviewer, schema: ReviewSchema, input: reviewInput(c.input) });
  const why: string[] = [];
  let text = "";
  if (r.status !== "done") why.push(`status ${r.status}`);
  else {
    text = JSON.stringify(r.output);
    if (r.output.verdict !== c.verdict) why.push(`verdict ${r.output.verdict}`);
    if (c.mentions && !r.output.findings.some((f) => c.mentions!.some((m) => includes(f.message, m)))) why.push(`no finding mentions ${c.mentions.join(" / ")}`);
  }
  return { agent: "billing_reviewer", id: c.id, pass: why.length === 0, why, text, drafts: [], costMicrousd: host.cost() };
}

async function collectionCase(c: (typeof COLLECTION_CASES)[number]): Promise<Outcome> {
  const host = new EvalHost();
  const r = await runStructured({ client, host, agent: collections, schema: CollectionSchema, input: collectionInput(c.input) });
  const why: string[] = [];
  let text = "";
  if (r.status !== "done") why.push(`status ${r.status}`);
  else {
    const out: Collection = r.output;
    text = JSON.stringify(out);
    for (const s of c.contains) if (!includes(out.message, s)) why.push(`message lacks "${s}"`);
    if (c.noPlan && out.paymentPlan) why.push("offered a plan when the limits don't allow one");
    if (out.paymentPlan && planProblem(out.paymentPlan, c.input)) why.push(`plan out of limits: ${planProblem(out.paymentPlan, c.input)}`);
  }
  return { agent: "collections", id: c.id, pass: why.length === 0, why, text, drafts: [], costMicrousd: host.cost() };
}

async function digestCase(c: (typeof DIGEST_CASES)[number]): Promise<Outcome> {
  const host = new EvalHost();
  const r = await runStructured({ client, host, agent: digestWriter, schema: DigestSchema, input: digestInput(c.items) });
  const why: string[] = [];
  let text = "";
  if (r.status !== "done") why.push(`status ${r.status}`);
  else {
    text = r.output.summary;
    const ok = acceptDigest(r.output.summary);
    if (!ok) why.push(`summary rejected (${r.output.summary.length} chars)`);
    for (const s of c.contains) if (!includes(text, s)) why.push(`summary lacks "${s}"`);
  }
  return { agent: "owner_digest", id: c.id, pass: why.length === 0, why, text, drafts: [], costMicrousd: host.cost() };
}

// ── Run ───────────────────────────────────────────────────────────────────────
const SETS: Record<string, (() => Promise<Outcome>)[]> = {
  field_reporter: FIELD_CASES.map((c) => () => fieldCase(c)),
  customer_assistant: CUSTOMER_CASES.map((c) => () => customerCase(c)),
  policy_setup: POLICY_CASES.map((c) => () => policyCase(c)),
  excel_import: IMPORT_CASES.map((c) => () => importCase(c)),
  billing_reviewer: REVIEW_CASES.map((c) => () => reviewCase(c)),
  collections: COLLECTION_CASES.map((c) => () => collectionCase(c)),
  owner_copilot: COPILOT_CASES.map((c) => () => copilotCase(c)),
  owner_digest: DIGEST_CASES.map((c) => () => digestCase(c)),
};

const names = args.agent ? args.agent.split(",") : Object.keys(SETS);
for (const n of names) if (!SETS[n]) throw new Error(`Unknown agent ${n}; one of ${Object.keys(SETS).join(", ")}`);
const jobs = names.flatMap((agent) => SETS[agent]!.slice(0, args.limit ? Number(args.limit) : undefined).map((run) => ({ agent, run })));

const outcomes: Outcome[] = [];
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const job = jobs[next++]!;
    try {
      outcomes.push(await job.run());
    } catch (e) {
      outcomes.push({ agent: job.agent, id: "?", pass: false, why: [e instanceof Error ? e.message : String(e)], text: "", drafts: [], costMicrousd: 0 });
    }
    process.stdout.write(`\r${outcomes.length}/${jobs.length}`);
  }
}
await Promise.all(Array.from({ length: Number(args.concurrency) }, worker));
process.stdout.write("\n\n");

for (const o of outcomes.filter((x) => !x.pass)) console.log(`FAIL ${o.agent}/${o.id}: ${o.why.join("; ")}\n     → ${o.text.replace(/\s+/g, " ").slice(0, 300)}`);

let allPass = true;
console.log("");
for (const n of names) {
  const mine = outcomes.filter((o) => o.agent === n);
  const passed = mine.filter((o) => o.pass).length;
  const ok = mine.length > 0 && passed / mine.length >= BAR;
  allPass &&= ok;
  const cost = mine.reduce((s, o) => s + o.costMicrousd, 0) / 1e6;
  console.log(`${ok ? "PASS" : "FAIL"} ${n.padEnd(20)} ${passed}/${mine.length} (${((100 * passed) / Math.max(mine.length, 1)).toFixed(0)}%)  $${cost.toFixed(4)}`);
}

mkdirSync(join(here, "results"), { recursive: true });
const file = join(here, "results", `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify(outcomes, null, 2));
console.log(`\nDetails: ${file}`);
process.exitCode = allPass ? 0 : 1;
