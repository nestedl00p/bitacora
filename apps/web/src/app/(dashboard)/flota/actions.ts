"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

const MachineInput = z.object({
  id: z.uuid().optional(),
  name: z.string().min(1).max(80),
  serial: z.string().max(80).optional(),
  categoryId: z.uuid().optional(),
});

export async function saveMachine(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = MachineInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const row = { name: parsed.data.name, serial: parsed.data.serial ?? null, category_id: parsed.data.categoryId ?? null };

  const supabase = await createClient();
  const { data, error } = parsed.data.id
    ? await supabase.from("machines").update(row).eq("id", parsed.data.id).eq("org_id", m.orgId).select("id").single()
    : await supabase.from("machines").insert({ ...row, org_id: m.orgId }).select("id").single();
  if (error) return dbFailure(error);

  revalidatePath("/flota");
  redirect(`/flota/${data.id}`);
}

/** Retire (or bring back) a machine. The status triggers recompute rented/down/available on return. */
export async function setRetired(id: string, retired: boolean): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("machines")
    .update({ status: retired ? "retired" : "available" })
    .eq("id", id)
    .eq("org_id", m.orgId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidatePath("/flota");
  return { ok: true };
}

const CategoryInput = z.object({
  id: z.uuid().optional(),
  name: z.string().min(1).max(80),
  policyId: z.uuid().optional(),
});

export async function saveCategory(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = CategoryInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const row = { name: parsed.data.name, default_policy_id: parsed.data.policyId ?? null };

  const supabase = await createClient();
  const { data, error } = parsed.data.id
    ? await supabase.from("machine_categories").update(row).eq("id", parsed.data.id).eq("org_id", m.orgId).select("id")
    : await supabase.from("machine_categories").insert({ ...row, org_id: m.orgId }).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidatePath("/flota", "layout");
  return { ok: true };
}

/** Issues a new QR code for a machine; the printed label stops working. Owners only (checked in the database). */
export async function newQrCode(id: string): Promise<ActionState> {
  await requireMembership();
  const supabase = await createClient();
  const { error } = await supabase.rpc("regenerate_qr_token", { p_machine: id });
  if (error) return dbFailure(error);
  revalidatePath(`/flota/${id}`);
  return { ok: true };
}
