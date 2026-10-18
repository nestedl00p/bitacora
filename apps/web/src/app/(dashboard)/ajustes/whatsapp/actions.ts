"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, dbFailure, failure } from "@/lib/action";
import { normalizePhone } from "@/lib/phone";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/** Turns WhatsApp sending on or off for the org. Owners only (RLS on orgs). */
export async function setWhatsApp(on: boolean, _state: ActionState, _form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { error } = await supabase.from("orgs").update({ whatsapp_enabled: on }).eq("id", m.orgId);
  if (error) return dbFailure(error);
  revalidatePath("/ajustes", "layout");
  return { ok: true };
}

/** A member's WhatsApp number for owner alerts. The database allows your own, or anyone's if you're an owner. */
export async function setPhone(userId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const phone = normalizePhone(form.get("phone")?.toString());
  if (!phone) return failure("whatsapp.badPhone");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_member_phone", { p_org: m.orgId, p_user: userId, p_phone: phone });
  if (error) return dbFailure(error);
  revalidatePath("/ajustes/whatsapp");
  return { ok: true };
}

export async function removePhone(userId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_member_phone", { p_org: m.orgId, p_user: userId, p_phone: null as unknown as string });
  if (error) return dbFailure(error);
  revalidatePath("/ajustes/whatsapp");
  return { ok: true };
}
