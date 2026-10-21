"use server";

import { policySetup, policySetupInput } from "@bitacora/agents";
import { PolicySchema } from "@bitacora/billing";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { runForMember } from "@/lib/agents/dashboard";
import { requireMembership, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

const Input = z.object({ policyId: z.uuid().optional(), proposal: z.uuid().optional(), config: z.string().min(2) });

/** Saves a new policy or a new version of one. The config is validated here, not trusted from the browser. */
export async function savePolicy(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("common.ownerOnly");
  const input = Input.safeParse(formValues(form));
  if (!input.success) return failure("common.invalid");
  let config;
  try {
    config = PolicySchema.parse(JSON.parse(input.data.config));
  } catch {
    return failure("common.invalid");
  }

  const supabase = await createClient();
  const { data: policyId, error } = await supabase.rpc("save_policy", {
    p_org: m.orgId,
    p_policy: input.data.policyId ?? (null as unknown as string),
    p_name: config.name,
    p_config: config,
  });
  if (error) return dbFailure(error);
  // Saved from the policy assistant's proposal: the proposal is done.
  if (input.data.proposal) {
    await supabase.rpc("resolve_agent_draft", { p_draft: input.data.proposal, p_status: "applied", p_result: policyId });
  }

  revalidatePath("/ajustes", "layout");
  redirect(`/ajustes/politicas/${policyId}`);
}

export interface ProposalState {
  error?: string;
  text?: string;
  proposalId?: string;
}

/** Runs the policy assistant on the owner's description. The proposal opens in this editor; nothing is saved until the owner saves it. */
export async function proposePolicy(_: ProposalState, form: FormData): Promise<ProposalState> {
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  if (m.role !== "owner") return failure("common.ownerOnly");
  const description = form.get("description")?.toString().trim() ?? "";
  if (description.length < 5 || description.length > 3000) return failure("common.invalid");
  const r = await runForMember({
    m,
    userId: user.id,
    agent: policySetup,
    data: {},
    input: policySetupInput({ now: new Date(), timezone: m.timezone, description }),
    summary: description,
  });
  if (!r.ok) return failure(r.error === "noKey" ? "agents.noKey" : `agents.errors.${r.error}`);
  return { text: r.result.text, proposalId: r.result.drafts.at(-1) };
}

export async function makeDefaultPolicy(policyId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase.from("orgs").update({ default_policy_id: policyId }).eq("id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidatePath("/ajustes", "layout");
  return { ok: true };
}
