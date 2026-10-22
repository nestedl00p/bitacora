"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, dbFailure, failure } from "@/lib/action";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

// What an owner does with an agent's proposal. Field reports become real records through
// public.apply_agent_draft (as the owner, with RLS and the downtime/reading rules); anything
// else is marked done or dismissed. Only owners: the database refuses everyone else.

export async function applyDraft(id: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { error } = await supabase.rpc("apply_agent_draft", { p_draft: id });
  if (error) return dbFailure(error);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function resolveDraft(id: string, status: "applied" | "dismissed"): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { error } = await supabase.rpc("resolve_agent_draft", { p_draft: id, p_status: status, p_result: null as unknown as string });
  if (error) return dbFailure(error);
  revalidatePath("/", "layout");
  return { ok: true };
}
