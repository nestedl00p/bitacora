"use server";

import { AGENTS, isAgentName } from "@bitacora/agents";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/** Turns one agent on or off for the org. The database keeps the list to known agents; the plan decides whether it runs. */
export async function setAgent(agent: string, on: boolean): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  if (!isAgentName(agent)) return failure("errors.invalid");
  const supabase = await createClient();
  const { data: org, error: readError } = await supabase.from("orgs").select("agents_enabled").eq("id", m.orgId).single();
  if (readError) return dbFailure(readError);
  const next = new Set(org.agents_enabled);
  if (on) next.add(agent);
  else next.delete(agent);
  const { error } = await supabase
    .from("orgs")
    .update({ agents_enabled: AGENTS.filter((a) => next.has(a)) })
    .eq("id", m.orgId);
  if (error) return dbFailure(error);
  revalidatePath("/", "layout");
  return { ok: true };
}

const Limits = z.object({
  installments: z.coerce.number().int().min(0).max(12),
  days: z.coerce.number().int().min(7).max(365),
});

export async function savePaymentPlanLimits(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const parsed = Limits.safeParse(formValues(form));
  if (!parsed.success) return failure("errors.invalid");
  const supabase = await createClient();
  const { error } = await supabase
    .from("orgs")
    .update({ payment_plan_max_installments: parsed.data.installments, payment_plan_max_days: parsed.data.days })
    .eq("id", m.orgId);
  if (error) return dbFailure(error);
  revalidatePath("/ajustes/asistentes");
  return { ok: true };
}
