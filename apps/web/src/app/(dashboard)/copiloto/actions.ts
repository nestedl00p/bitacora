"use server";

import { copilotInput, ownerCopilot } from "@bitacora/agents";
import { revalidatePath } from "next/cache";
import { type ActionState, failure } from "@/lib/action";
import { copilotData } from "@/lib/agents/data";
import { endConversation, runForMember } from "@/lib/agents/dashboard";
import { requireMembership, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export async function askCopilot(_: ActionState, form: FormData): Promise<ActionState> {
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  if (m.role !== "owner") return failure("errors.forbidden");
  const question = form.get("question")?.toString().trim() ?? "";
  if (!question || question.length > 1000) return failure("errors.invalid");
  const r = await runForMember({
    m,
    userId: user.id,
    agent: ownerCopilot,
    data: copilotData(await createClient(), m.orgId, m.timezone),
    input: copilotInput({ now: new Date(), timezone: m.timezone, org: m.orgName, question }),
    converse: true,
    summary: question,
  });
  if (!r.ok) return failure(r.error === "noKey" ? "agents.noKey" : `agents.errors.${r.error}`);
  revalidatePath("/copiloto");
  return { ok: true };
}

export async function newConversation(): Promise<ActionState> {
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  await endConversation(m.orgId, user.id, "owner_copilot");
  revalidatePath("/copiloto");
  return { ok: true };
}
