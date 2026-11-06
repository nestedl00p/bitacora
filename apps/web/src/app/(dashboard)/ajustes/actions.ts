"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { requireMembership } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";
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

const ROLES = ["owner", "staff", "mechanic", "operator"] as const;

const MemberInput = z.object({
  email: z.email(),
  name: z.string().min(1).max(80),
  role: z.enum(ROLES),
});

/**
 * Adds someone to the org by email. Owners only (RLS); the plan's user limit is checked by the
 * database. Someone without an account gets an invitation email to set their password.
 */
export async function addMember(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const parsed = MemberInput.safeParse(formValues(form));
  if (!parsed.success) return failure("settings.memberInvalid");
  const email = parsed.data.email.toLowerCase();

  const supabase = await createClient();
  // The database enforces the plan's user limit on insert, but by then an invitation would already
  // be out. Checked first so nobody is emailed into an org they can't join.
  const [{ data: org, error: orgError }, { count, error: countError }] = await Promise.all([
    supabase.from("orgs").select("plans(max_users)").eq("id", m.orgId).single(),
    supabase.from("org_members").select("user_id", { count: "exact", head: true }).eq("org_id", m.orgId),
  ]);
  if (orgError) return dbFailure(orgError);
  if (countError) return dbFailure(countError);
  const maxUsers = org.plans?.max_users ?? null;
  if (maxUsers !== null && (count ?? 0) >= maxUsers) return failure("errors.planUsers");

  // Looked up and invited with the service role; the membership below is written as the owner.
  const admin = createAdminClient();
  const { data: existing, error: lookupError } = await admin.rpc("auth_user_id_by_email", { p_email: email });
  if (lookupError) return dbFailure(lookupError);
  let userId = existing;
  let invited = false;
  if (!userId) {
    const { data, error } = await admin.auth.admin.inviteUserByEmail(email);
    if (error || !data.user) return failure("settings.inviteFailed");
    userId = data.user.id;
    invited = true;
  }

  const { error } = await supabase
    .from("org_members")
    .insert({ org_id: m.orgId, user_id: userId, role: parsed.data.role, display_name: parsed.data.name });
  if (error) {
    // Someone else filled the last seat in the meantime: the account just invited belongs to no
    // org, so it goes, and its link stops working.
    if (invited) await admin.auth.admin.deleteUser(userId);
    return error.code === "23505" ? failure("settings.alreadyMember") : dbFailure(error);
  }
  revalidatePath("/ajustes");
  return { ok: true };
}

/** Owners only (RLS); the database keeps at least one owner. */
export async function setRole(userId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const role = z.enum(ROLES).safeParse(form.get("role"));
  if (!role.success) return failure("common.invalid");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("org_members")
    .update({ role: role.data })
    .eq("org_id", m.orgId)
    .eq("user_id", userId)
    .select("user_id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Takes someone off the org; their account and what they recorded stay. Owners only (RLS). */
export async function removeMember(userId: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase.from("org_members").delete().eq("org_id", m.orgId).eq("user_id", userId).select("user_id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidatePath("/ajustes");
  return { ok: true };
}
