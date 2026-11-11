"use server";

import { PolicySchema, PRESETS } from "@bitacora/billing";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { requireAdmin } from "@/lib/admin";
import { MANUAL_STEPS, MEMBER_ROLES } from "@/lib/backoffice";
import { appOrigin } from "@/lib/origin";
import { createAdminClient } from "@/lib/supabase/admin";

// Every action here starts with requireAdmin(): the service-role client bypasses RLS, so that
// check is what keeps the backoffice to the platform's own staff. Writes to a company go through
// the admin_* database functions, which put "admin:<email>" in the audit log.

type Db = ReturnType<typeof createAdminClient>;

const DEFAULT_PRESET = "mejor_tarifa";

const OrgSettings = {
  orgName: z.string().min(1).max(120),
  plan: z.string().min(1).max(40),
  timezone: z.string().min(1).max(64),
  fuelUnit: z.enum(["l", "gal"]),
};

const OnboardInput = z.object({
  ...OrgSettings,
  ownerEmail: z.email(),
  ownerName: z.string().min(1).max(80),
  contactPhone: z.string().max(40).optional(),
  notes: z.string().max(4000).optional(),
});

const Uuid = z.uuid();

/** The account with that email, or a freshly invited one (they get an email to set a password). */
async function findOrInvite(db: Db, email: string): Promise<{ userId: string; invited: boolean } | null> {
  const { data: existing, error } = await db.rpc("auth_user_id_by_email", { p_email: email });
  if (error) return null;
  if (existing) return { userId: existing, invited: false };
  const { data, error: inviteError } = await db.auth.admin.inviteUserByEmail(email);
  if (inviteError || !data.user) return null;
  return { userId: data.user.id, invited: true };
}

/**
 * Onboards a company: creates it on the chosen plan with the preset policies and holidays, and
 * makes the given person its owner. Someone without an account is invited by email first.
 */
export async function onboardClient(_: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = OnboardInput.safeParse(formValues(form));
  if (!parsed.success) return failure("backoffice.onboard.invalid");
  const input = parsed.data;

  const db = createAdminClient();
  const owner = await findOrInvite(db, input.ownerEmail.toLowerCase());
  if (!owner) return failure("settings.inviteFailed");

  const { data: orgId, error } = await db.rpc("admin_create_org", {
    p_actor: admin.actor,
    p_name: input.orgName,
    p_owner: owner.userId,
    p_owner_name: input.ownerName,
    p_plan: input.plan,
    p_timezone: input.timezone,
    p_fuel_unit: input.fuelUnit,
    p_policies: PRESETS.map((preset) => ({
      name: preset.name_es,
      preset_id: preset.id,
      config: PolicySchema.parse(preset.policy),
      is_default: preset.id === DEFAULT_PRESET,
    })),
    p_contact_phone: input.contactPhone,
    p_notes: input.notes,
  });
  if (error || !orgId) {
    // The account just invited belongs to no company: it goes, and its link stops working.
    if (owner.invited) await db.auth.admin.deleteUser(owner.userId);
    return error ? dbFailure(error) : failure("common.invalid");
  }

  revalidatePath("/admin");
  redirect(`/admin/clientes/${orgId}?alta=${owner.invited ? "invitada" : "agregada"}`);
}

/** Name, plan, time zone and fuel unit. */
export async function updateClient(orgId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = z.object(OrgSettings).safeParse(formValues(form));
  if (!parsed.success || !Uuid.safeParse(orgId).success) return failure("common.invalid");
  const { error } = await createAdminClient().rpc("admin_update_org", {
    p_actor: admin.actor,
    p_org: orgId,
    p_name: parsed.data.orgName,
    p_plan: parsed.data.plan,
    p_timezone: parsed.data.timezone,
    p_fuel_unit: parsed.data.fuelUnit,
  });
  if (error) return dbFailure(error);
  revalidatePath("/", "layout");
  return { ok: true };
}

const NotesInput = z.object({
  contactPhone: z.string().max(40).optional(),
  notes: z.string().max(4000).optional(),
});

/** The contact phone and notes only the backoffice sees. */
export async function saveNotes(orgId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = NotesInput.safeParse(formValues(form));
  if (!parsed.success || !Uuid.safeParse(orgId).success) return failure("common.invalid");
  const { error } = await createAdminClient().rpc("admin_save_notes", {
    p_actor: admin.actor,
    p_org: orgId,
    p_contact_phone: parsed.data.contactPhone ?? "",
    p_notes: parsed.data.notes ?? "",
  });
  if (error) return dbFailure(error);
  revalidatePath(`/admin/clientes/${orgId}`);
  return { ok: true };
}


/** Ticks or unticks a setup step that's done by hand (labels delivered, setup fee paid). */
export async function setMilestone(orgId: string, step: string, done: boolean): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsedStep = z.enum(MANUAL_STEPS).safeParse(step);
  if (!parsedStep.success || !Uuid.safeParse(orgId).success) return failure("common.invalid");
  const { error } = await createAdminClient().rpc("admin_set_milestone", {
    p_actor: admin.actor,
    p_org: orgId,
    p_step: parsedStep.data === "labels" ? "labels" : "setup_fee",
    p_done: done,
  });
  if (error) return dbFailure(error);
  revalidatePath(`/admin/clientes/${orgId}`);
  return { ok: true };
}

/** Pauses or restores a company's access to the dashboard. Nothing is deleted. */
export async function setSuspended(orgId: string, suspended: boolean): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!Uuid.safeParse(orgId).success) return failure("common.invalid");
  const { error } = await createAdminClient().rpc("admin_set_org_suspended", {
    p_actor: admin.actor,
    p_org: orgId,
    p_suspended: suspended,
  });
  if (error) return dbFailure(error);
  revalidatePath("/", "layout");
  return { ok: true };
}

const MemberInput = z.object({
  email: z.email(),
  name: z.string().min(1).max(80),
  role: z.enum(MEMBER_ROLES),
});

/** Adds someone to a company, inviting them by email if they have no account. */
export async function addClientMember(orgId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin();
  const parsed = MemberInput.safeParse(formValues(form));
  if (!parsed.success || !Uuid.safeParse(orgId).success) return failure("settings.memberInvalid");

  const db = createAdminClient();
  // The database enforces the plan's user limit on insert, but by then an invitation would
  // already be out. Checked first so nobody is emailed into a company they can't join.
  const [{ data: org, error: orgError }, { count, error: countError }] = await Promise.all([
    db.from("orgs").select("plans(max_users)").eq("id", orgId).single(),
    db.from("org_members").select("user_id", { count: "exact", head: true }).eq("org_id", orgId),
  ]);
  if (orgError) return dbFailure(orgError);
  if (countError) return dbFailure(countError);
  const maxUsers = org.plans?.max_users ?? null;
  if (maxUsers !== null && (count ?? 0) >= maxUsers) return failure("errors.planUsers");

  const person = await findOrInvite(db, parsed.data.email.toLowerCase());
  if (!person) return failure("settings.inviteFailed");
  const { error } = await db.rpc("admin_add_member", {
    p_actor: admin.actor,
    p_org: orgId,
    p_user: person.userId,
    p_role: parsed.data.role,
    p_display_name: parsed.data.name,
  });
  if (error) {
    if (person.invited) await db.auth.admin.deleteUser(person.userId);
    return error.code === "23505" ? failure("settings.alreadyMember") : dbFailure(error);
  }
  revalidatePath(`/admin/clientes/${orgId}`);
  return { ok: true };
}

/** Takes someone off a company; their account and what they recorded stay. The last owner can't go. */
export async function removeClientMember(orgId: string, userId: string): Promise<ActionState> {
  const admin = await requireAdmin();
  if (!Uuid.safeParse(orgId).success || !Uuid.safeParse(userId).success) return failure("common.invalid");
  const { error } = await createAdminClient().rpc("admin_remove_member", { p_actor: admin.actor, p_org: orgId, p_user: userId });
  if (error) return dbFailure(error);
  revalidatePath(`/admin/clientes/${orgId}`);
  return { ok: true };
}

export interface LinkState extends ActionState {
  link?: string;
}

/**
 * A one-time link that signs a member in and takes them to set their password, for when the
 * invitation email got lost: the admin sends it themselves (WhatsApp, usually). Only for people
 * who have never signed in, so it can't be used to get into an account that's in use.
 */
export async function accessLink(orgId: string, userId: string): Promise<LinkState> {
  await requireAdmin();
  if (!Uuid.safeParse(orgId).success || !Uuid.safeParse(userId).success) return failure("common.invalid");
  const db = createAdminClient();
  const { data: members, error } = await db.rpc("admin_org_members", { p_org: orgId });
  if (error) return dbFailure(error);
  const member = members.find((m) => m.user_id === userId);
  if (!member?.email || member.last_sign_in_at) return failure("backoffice.members.linkNotPending");

  const { data, error: linkError } = await db.auth.admin.generateLink({ type: "recovery", email: member.email });
  const token = data?.properties?.hashed_token;
  if (linkError || !token) return failure("backoffice.members.linkFailed");
  return { ok: true, link: `${await appOrigin()}/auth/confirm?token_hash=${encodeURIComponent(token)}&type=recovery` };
}
