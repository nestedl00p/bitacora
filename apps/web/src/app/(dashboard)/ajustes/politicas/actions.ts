"use server";

import { PolicySchema } from "@bitacora/billing";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

const Input = z.object({ policyId: z.uuid().optional(), config: z.string().min(2) });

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

  revalidatePath("/ajustes", "layout");
  redirect(`/ajustes/politicas/${policyId}`);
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
