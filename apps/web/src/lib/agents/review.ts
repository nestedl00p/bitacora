import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import {
  billingReviewer,
  type Review,
  ReviewSchema,
  type ReviewInput,
  resultFingerprint,
  reviewBatchRequest,
  reviewInput,
  reviewSummary,
  runStructured,
} from "@bitacora/agents";
import { type BillingResult, PolicySchema } from "@bitacora/billing";
import type { Database, Json } from "@bitacora/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import { agentHost } from "./host";

// The billing reviewer: notes on a draft billing run before it's issued. Every hour the
// reviews job batches the drafts that have no review for their current numbers (Message
// Batches API, half price) and collects finished batches; the run's page can also ask for one
// right away. Reviews are drafts of kind run_review: advisory, dismissed by the owner.

type Db = SupabaseClient<Database>;

const check = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};

const DAY = 86_400_000;
const UNSETTLED = { pending: "sin respuesta del cliente", disputed: "en desacuerdo" } as const;

interface DraftRun {
  id: string;
  org_id: string;
  contract_id: string;
  period_start: string;
  period_end: string;
  result: Json;
}

/** What the reviewer needs about one draft run. */
async function loadReviewInput(db: Db, run: DraftRun, timezone: string): Promise<ReviewInput> {
  const [contract, previous, downtime, readings] = await Promise.all([
    db.from("contracts").select("policy_snapshot, customers(name), contract_machines(machine_id, policy_snapshot)").eq("id", run.contract_id).single(),
    db
      .from("billing_runs")
      .select("total_cents, period_start, period_end")
      .eq("contract_id", run.contract_id)
      .eq("status", "issued")
      .lt("period_start", run.period_start)
      .order("period_start", { ascending: false })
      .limit(3),
    db
      .from("downtime_events")
      .select("started_at, ended_at, customer_status, machines(name)")
      .eq("contract_id", run.contract_id)
      .lt("started_at", run.period_end)
      .or(`ended_at.is.null,ended_at.gt.${run.period_start}`)
      .or("ended_at.is.null,customer_status.neq.confirmed"),
    db.from("usage_readings").select("id", { count: "exact", head: true }).eq("contract_id", run.contract_id).gte("read_at", run.period_start).lt("read_at", run.period_end),
  ]);
  const c = check(contract);
  const policies = [c.policy_snapshot, ...c.contract_machines.map((cm) => cm.policy_snapshot)].map((p) => (p ? PolicySchema.safeParse(p) : null));
  const main = policies[0]?.success ? policies[0].data : null;
  return {
    customer: c.customers?.name ?? "",
    timezone,
    policyName: main?.name ?? "—",
    hourly: policies.some((p) => p?.success && !!p.data.rates.hour),
    result: run.result as unknown as BillingResult,
    previous: check(previous).map((p) => ({ totalCents: p.total_cents, days: Math.round((Date.parse(p.period_end) - Date.parse(p.period_start)) / DAY) })),
    unsettledDowntime: check(downtime).map((d) => ({
      machine: d.machines?.name ?? "",
      startedAt: d.started_at,
      endedAt: d.ended_at,
      status: d.ended_at === null ? "sigue abierto" : (UNSETTLED[d.customer_status as keyof typeof UNSETTLED] ?? d.customer_status),
    })),
    readingsInPeriod: readings.count ?? 0,
  };
}

/** Saves a review as the run's current one; earlier reviews still pending are superseded. */
async function saveReview(db: Db, run: DraftRun, review: Review, fingerprint: string, sessionId: string | null = null) {
  check(
    await db
      .from("agent_drafts")
      .update({ status: "dismissed", reviewed_at: new Date().toISOString() })
      .eq("related_id", run.id)
      .eq("kind", "run_review")
      .eq("status", "pending"),
  );
  check(
    await db.from("agent_drafts").insert({
      org_id: run.org_id,
      agent: "billing_reviewer",
      session_id: sessionId,
      kind: "run_review",
      summary: reviewSummary(review),
      payload: { fingerprint, total_cents: (run.result as unknown as BillingResult).totalCents, verdict: review.verdict, findings: review.findings } as unknown as { [key: string]: Json },
      related_id: run.id,
      source: "job",
    }),
  );
}

/** Reviews one draft run now (the run page's button). The caller has checked the user is an owner of the org. */
export async function reviewRunNow(db: Db, orgId: string, runId: string): Promise<{ ok: true } | { error: "not_draft" | "capped" | "failed" }> {
  const { data: run } = await db.from("billing_runs").select("id, org_id, contract_id, period_start, period_end, result, status").eq("id", runId).eq("org_id", orgId).maybeSingle();
  if (!run || run.status !== "draft") return { error: "not_draft" };
  const { data: org } = await db.from("orgs").select("timezone").eq("id", orgId).single();
  const host = agentHost(db, { orgId, timezone: org!.timezone, source: "dashboard" });
  const r = await runStructured({ client: new Anthropic(), host, agent: billingReviewer, schema: ReviewSchema, input: reviewInput(await loadReviewInput(db, run, org!.timezone)) });
  if (r.status === "capped") return { error: "capped" };
  if (r.status !== "done") return { error: "failed" };
  await saveReview(db, run, r.output, resultFingerprint(run.result));
  return { ok: true };
}

/** Batches every draft run without a review of its current numbers, across orgs that run the reviewer. */
export async function submitReviewBatch(db: Db): Promise<{ batch: string | null; requests: number }> {
  const orgs = check(await db.from("orgs").select("id, timezone").contains("agents_enabled", ["billing_reviewer"]));
  const requests: ReturnType<typeof reviewBatchRequest>[] = [];
  const index: Record<string, { org_id: string; run_id: string; fingerprint: string }> = {};
  const queued = new Set<string>();
  for (const b of check(await db.from("agent_batches").select("requests").eq("status", "in_progress"))) {
    for (const v of Object.values(b.requests as Record<string, { run_id: string; fingerprint: string }>)) queued.add(`${v.run_id}:${v.fingerprint}`);
  }

  for (const org of orgs) {
    const budget = check(await db.rpc("agent_budget", { p_org: org.id, p_agent: "billing_reviewer" })) as unknown as { allowed: boolean };
    if (!budget.allowed) continue;
    const runs = check(await db.from("billing_runs").select("id, org_id, contract_id, period_start, period_end, result").eq("org_id", org.id).eq("status", "draft").limit(100));
    if (!runs.length) continue;
    const reviews = check(
      await db.from("agent_drafts").select("related_id, payload").eq("org_id", org.id).eq("kind", "run_review").in("related_id", runs.map((r) => r.id)),
    );
    const done = new Set(reviews.map((r) => `${r.related_id}:${(r.payload as { fingerprint?: string }).fingerprint}`));
    for (const run of runs) {
      const fingerprint = resultFingerprint(run.result);
      const key = `${run.id}:${fingerprint}`;
      if (done.has(key) || queued.has(key) || requests.length >= 500) continue;
      const customId = `r${requests.length}`;
      requests.push(reviewBatchRequest(customId, await loadReviewInput(db, run, org.timezone)));
      index[customId] = { org_id: org.id, run_id: run.id, fingerprint };
    }
  }
  if (!requests.length) return { batch: null, requests: 0 };
  const batch = await new Anthropic().messages.batches.create({ requests });
  check(await db.from("agent_batches").insert({ id: batch.id, agent: "billing_reviewer", requests: index }));
  return { batch: batch.id, requests: requests.length };
}

/** Collects finished batches: meters each result at batch prices and saves the reviews whose run hasn't changed since. */
export async function collectReviewBatches(db: Db): Promise<{ collected: number; saved: number }> {
  const client = new Anthropic();
  const out = { collected: 0, saved: 0 };
  const pending = check(await db.from("agent_batches").select("id, requests, created_at").eq("status", "in_progress"));
  for (const b of pending) {
    const batch = await client.messages.batches.retrieve(b.id);
    if (batch.processing_status !== "ended") continue;
    const index = b.requests as Record<string, { org_id: string; run_id: string; fingerprint: string }>;
    for await (const item of await client.messages.batches.results(b.id)) {
      const ref = index[item.custom_id];
      if (!ref || item.result.type !== "succeeded") continue;
      const message = item.result.message;
      const { data: org } = await db.from("orgs").select("timezone").eq("id", ref.org_id).single();
      await agentHost(db, { orgId: ref.org_id, timezone: org?.timezone ?? "UTC", source: "job" }).meter({
        agent: "billing_reviewer",
        sessionId: null,
        model: message.model,
        usage: message.usage,
        batch: true,
      });
      const text = message.content.find((c) => c.type === "text");
      let parsed;
      try {
        parsed = ReviewSchema.safeParse(text && text.type === "text" ? JSON.parse(text.text) : null);
      } catch {
        continue;
      }
      if (!parsed.success) continue;
      const { data: run } = await db.from("billing_runs").select("id, org_id, contract_id, period_start, period_end, result, status").eq("id", ref.run_id).maybeSingle();
      // Recalculated or issued while the batch ran: this review is about numbers that no longer exist.
      if (!run || run.status !== "draft" || resultFingerprint(run.result) !== ref.fingerprint) continue;
      await saveReview(db, run, parsed.data, ref.fingerprint);
      out.saved++;
    }
    check(await db.from("agent_batches").update({ status: "ended", ended_at: new Date().toISOString() }).eq("id", b.id));
    out.collected++;
  }
  return out;
}
