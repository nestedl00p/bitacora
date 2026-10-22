import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import {
  type AgentName,
  compactHistory,
  customerAssistant,
  customerAssistantInput,
  type FieldPhoto,
  fieldReporter,
  fieldReporterInput,
  runAgent,
  type RunResult,
} from "@bitacora/agents";
import type { Database, Json } from "@bitacora/db";
import { readDashboardPhoto } from "@bitacora/photo-reader";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { downloadMedia } from "../whatsapp/media";
import type { InboundMessage } from "../whatsapp/webhook";
import { customerAssistantData, fieldReporterData } from "./data";
import { agentHost, aiConfigured, openSession, saveSession } from "./host";
import { meterPhotoCheck } from "./usage";

// WhatsApp messages that aren't answers to a downtime prompt go to an agent: a field report
// from a member of the org, or a question from a customer. The webhook only queues the job
// (public.agent_jobs, keyed by the message id so Meta's retries don't run it twice) and runs
// it right after answering Meta; /api/cron/agents picks up whatever didn't finish. Replies go
// through the outbox like every other message.

type Db = SupabaseClient<Database>;

const Route = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("member"), org_id: z.string(), user_id: z.string(), role: z.string(), name: z.string().nullable() }),
  z.object({ kind: z.literal("customer"), org_id: z.string(), customer_id: z.string(), name: z.string() }),
]);

const JobInput = z.object({
  channel: z.literal("whatsapp"),
  message_id: z.string(),
  from: z.string(),
  text: z.string().nullable(),
  media: z.object({ kind: z.enum(["image", "audio"]), id: z.string(), mimeType: z.string().nullable() }).nullable(),
  route: Route,
});
type JobInput = z.infer<typeof JobInput>;

/** Attempts before a job gives up and sends the fallback reply. */
const MAX_ATTEMPTS = 3;
const PHOTO_TYPES: Record<string, "image/jpeg" | "image/png" | "image/webp"> = { "image/jpeg": "image/jpeg", "image/png": "image/png", "image/webp": "image/webp" };

/** Queues an agent for an inbound message, when someone the org knows wrote it and the org runs that agent. Returns the job id. */
export async function enqueueWhatsAppAgent(db: Db, m: InboundMessage): Promise<string | null> {
  if (!aiConfigured() || (!m.text && !m.media)) return null;
  const { data, error } = await db.rpc("whatsapp_route", { p_from: m.from });
  if (error) throw new Error(error.message);
  const route = Route.safeParse(data);
  if (!route.success) return null;
  const agent: AgentName = route.data.kind === "member" ? "field_reporter" : "customer_assistant";
  const { data: budget, error: budgetError } = await db.rpc("agent_budget", { p_org: route.data.org_id, p_agent: agent });
  if (budgetError) throw new Error(budgetError.message);
  // Not in the plan, or turned off: the message is simply recorded, as before Phase 8. Over the
  // cap it's still queued, so the sender hears back.
  const reason = (budget as { reason: string | null }).reason;
  if (reason === "not_in_plan" || reason === "disabled") return null;

  const input: JobInput = { channel: "whatsapp", message_id: m.id, from: m.from, text: m.text, media: m.media, route: route.data };
  const { data: job, error: jobError } = await db
    .from("agent_jobs")
    .upsert({ org_id: route.data.org_id, agent, input: input as unknown as { [key: string]: Json }, dedupe_key: m.id }, { onConflict: "dedupe_key", ignoreDuplicates: true })
    .select("id")
    .maybeSingle();
  if (jobError) throw new Error(jobError.message);
  return job?.id ?? null;
}

/** Runs due jobs (or just `ids`). Safe to call concurrently: each job is leased by the run that claimed it. */
export async function runAgentJobs(
  db: Db,
  opts: { ids?: string[]; limit?: number; client?: Anthropic } = {},
): Promise<{ done: number; retried: number; failed: number }> {
  const client = opts.client ?? new Anthropic();
  const out = { done: 0, retried: 0, failed: 0 };
  const { data: jobs, error } = await db.rpc("claim_agent_jobs", { p_limit: opts.limit ?? 10, ...(opts.ids ? { p_ids: opts.ids } : {}) });
  if (error) throw new Error(error.message);
  for (const job of jobs ?? []) {
    const input = JobInput.safeParse(job.input);
    try {
      if (!input.success) throw new Error("unreadable job input");
      const sessionId = await runWhatsAppJob(db, client, job.org_id, input.data, job.attempts >= MAX_ATTEMPTS);
      await db.from("agent_jobs").update({ status: "done", session_id: sessionId, finished_at: new Date().toISOString(), last_error: null }).eq("id", job.id);
      out.done++;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.error("agent job", job.id, message);
      if (input.success && job.attempts < MAX_ATTEMPTS) {
        await db
          .from("agent_jobs")
          .update({ status: "queued", run_after: new Date(Date.now() + 2 ** job.attempts * 60_000).toISOString(), last_error: message })
          .eq("id", job.id);
        out.retried++;
      } else {
        if (input.success) await reply(db, job.org_id, input.data, await fallback(db, job.org_id, input.data)).catch(() => {});
        await db.from("agent_jobs").update({ status: "failed", finished_at: new Date().toISOString(), last_error: message }).eq("id", job.id);
        out.failed++;
      }
    }
  }
  return out;
}

async function reply(db: Db, orgId: string, input: JobInput, body: string, sessionId: string | null = null) {
  const { error } = await db
    .from("notifications")
    .insert({ org_id: orgId, channel: "whatsapp", template: "agent_reply", to: input.from, payload: { body }, related_id: sessionId });
  if (error) throw new Error(error.message);
}

async function fallback(db: Db, orgId: string, input: JobInput): Promise<string> {
  const { data: org } = await db.from("orgs").select("name").eq("id", orgId).single();
  const name = org?.name ?? "la empresa";
  return input.route.kind === "member"
    ? `No pude registrar su reporte en este momento. Por favor use el código QR de la máquina o avise a ${name}.`
    : `Gracias por escribir. En este momento no puedo responder; ${name} le contestará pronto.`;
}

/** The photo that came with a field report: stored with the readings' photos, and checked when the org has the check on. */
async function fieldPhoto(db: Db, client: Anthropic, orgId: string, input: JobInput, photoCheck: boolean): Promise<FieldPhoto | null> {
  if (input.media?.kind !== "image") return null;
  const media = await downloadMedia(input.media.id);
  const type = media && PHOTO_TYPES[media.mimeType];
  if (!media || !type) return null;
  const path = `${orgId}/whatsapp/${input.message_id}.${type.split("/")[1]!.replace("jpeg", "jpg")}`;
  const upload = await db.storage.from("usage-photos").upload(path, media.data, { contentType: type, upsert: true });
  if (upload.error) throw new Error(upload.error.message);
  if (!photoCheck) return { path, reading: null, model: null };
  try {
    const r = await readDashboardPhoto(client, { data: media.data.toString("base64"), mediaType: type });
    await meterPhotoCheck(db, orgId, r);
    return { path, reading: r.reading, model: r.model };
  } catch {
    return { path, reading: null, model: null }; // unverified, as on the QR page
  }
}

/** One message, one agent run. Returns the session id. Throws when it should be retried. */
async function runWhatsAppJob(db: Db, client: Anthropic, orgId: string, input: JobInput, lastAttempt: boolean): Promise<string | null> {
  const { data: org, error } = await db.from("orgs").select("name, timezone, photo_check, whatsapp_enabled").eq("id", orgId).single();
  if (error) throw new Error(error.message);
  if (!org.whatsapp_enabled) return null;

  if (input.media?.kind === "audio" && !input.text) {
    // Voice notes need speech-to-text first (build plan, Agents); not in this version.
    await reply(db, orgId, input, "Por ahora no puedo escuchar notas de voz. Por favor escríbame el mensaje.");
    return null;
  }

  const route = input.route;
  const agent = route.kind === "member" ? fieldReporter : customerAssistant;
  const session = await openSession(db, { orgId, agent: agent.name, channel: "whatsapp", subject: input.from });
  const now = new Date();
  const host =
    route.kind === "member"
      ? agentHost(db, { orgId, timezone: org.timezone, source: input.from, reportedBy: route.user_id })
      : agentHost(db, { orgId, timezone: org.timezone, source: input.from, customer: { id: route.customer_id, name: route.name, phone: input.from } });
  const { history, preamble } = await compactHistory({ client, host, agent: agent.name, history: session.messages, sessionId: session.id });

  let r: RunResult;
  if (route.kind === "member") {
    const photo = await fieldPhoto(db, client, orgId, input, org.photo_check);
    const text = fieldReporterInput({ now, timezone: org.timezone, org: org.name, sender: route.name, text: input.text, photo });
    r = await runAgent({
      client,
      host,
      agent: fieldReporter,
      data: fieldReporterData(db, orgId, org.timezone, photo),
      sessionId: session.id,
      history,
      input: preamble ? `${preamble}\n\n${text}` : text,
      trigger: { channel: "whatsapp", from: input.from, message_id: input.message_id, text: input.text?.slice(0, 300) ?? null },
      now,
    });
  } else {
    const text = customerAssistantInput({ now, timezone: org.timezone, org: org.name, customer: route.name, text: input.text ?? "" });
    r = await runAgent({
      client,
      host,
      agent: customerAssistant,
      data: customerAssistantData(db, orgId, route.customer_id),
      sessionId: session.id,
      history,
      input: preamble ? `${preamble}\n\n${text}` : text,
      trigger: { channel: "whatsapp", from: input.from, message_id: input.message_id, text: input.text?.slice(0, 300) ?? null },
      now,
    });
  }

  // An API failure is retried with the same message; the stored conversation is left as it was.
  if (r.status === "error" && !lastAttempt && r.drafts.length === 0) throw new Error(r.error ?? "agent error");
  await saveSession(db, session.id, r, { summary: `${route.name ?? input.from}: ${input.text ?? "(foto)"}` });

  if (r.status === "done" && r.text) {
    await reply(db, orgId, input, r.text, session.id);
  } else {
    // Capped, refused or cut off: the sender still hears back, and a customer's question still reaches the owner.
    if (route.kind === "customer" && input.text) {
      await host.createDraft({
        agent: "customer_assistant",
        sessionId: session.id,
        kind: "handoff",
        summary: input.text.slice(0, 300),
        payload: { question: input.text.slice(0, 500), reason: "other", unanswered: r.status },
      });
    }
    await reply(db, orgId, input, await fallback(db, orgId, input), session.id);
  }
  return session.id;
}
