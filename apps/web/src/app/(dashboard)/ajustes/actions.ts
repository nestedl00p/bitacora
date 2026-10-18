"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, dbFailure, failure } from "@/lib/action";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/** Sets a member's QR reporter PIN. The database allows your own, or anyone's if you're an owner. */
export async function setPin(userId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const pin = form.get("pin")?.toString().trim() ?? "";
  if (!/^\d{4,6}$/.test(pin)) return failure("errors.pinFormat");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_member_pin", { p_org: m.orgId, p_user: userId, p_pin: pin });
  if (error) return dbFailure(error);
  revalidatePath("/ajustes");
  return { ok: true };
}

export async function setPhotoCheck(on: boolean, _state: ActionState, _form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { error } = await supabase.from("orgs").update({ photo_check: on }).eq("id", m.orgId);
  if (error) return dbFailure(error);
  revalidatePath("/ajustes");
  return { ok: true };
}

export async function removePin(userId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_member_pin", { p_org: m.orgId, p_user: userId, p_pin: null as unknown as string });
  if (error) return dbFailure(error);
  revalidatePath("/ajustes");
  return { ok: true };
}
