"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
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

/** Liters or US gallons, for entering and showing fuel. Fills already recorded stay as they are (stored in liters). */
export async function setFuelUnit(unit: "l" | "gal", _state: ActionState, _form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { error } = await supabase.from("orgs").update({ fuel_unit: unit }).eq("id", m.orgId);
  if (error) return dbFailure(error);
  revalidatePath("/", "layout");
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

const BillingDefaults = z.object({
  cadence: z.enum(["monthly", "semimonthly", "weekly", "contract_end"]),
  terms: z.coerce.number().int().min(0).max(180),
});

/** The org's default billing cadence and payment terms (contracts can override both). */
export async function saveBillingDefaults(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const parsed = BillingDefaults.safeParse(formValues(form));
  if (!parsed.success) return failure("billing.terms.invalid");
  const supabase = await createClient();
  const { error } = await supabase
    .from("orgs")
    .update({ billing_cadence: parsed.data.cadence, payment_terms_days: parsed.data.terms })
    .eq("id", m.orgId);
  if (error) return dbFailure(error);
  revalidatePath("/", "layout");
  return { ok: true };
}
