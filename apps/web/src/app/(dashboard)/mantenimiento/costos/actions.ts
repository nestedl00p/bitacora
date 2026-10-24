"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { parseDollars } from "@/lib/money";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

const IncomeInput = z.object({
  machineId: z.uuid(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  amount: z.string(),
  notes: z.string().max(1000).optional(),
});

/** Income outside billing for a machine and month. Entering the same month again replaces it. Owners only. */
export async function saveIncome(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const parsed = IncomeInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const amount = parseDollars(parsed.data.amount);
  if (amount === null || amount === undefined) return failure("common.invalid");
  const supabase = await createClient();
  const { error } = await supabase.from("machine_income").upsert(
    {
      org_id: m.orgId,
      machine_id: parsed.data.machineId,
      month: `${parsed.data.month}-01`,
      amount_cents: amount,
      notes: parsed.data.notes ?? null,
    },
    { onConflict: "org_id,machine_id,month" },
  );
  if (error) return dbFailure(error);
  revalidatePath("/mantenimiento/costos");
  revalidatePath("/flota", "layout");
  return { ok: true };
}

export async function deleteIncome(id: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase.from("machine_income").delete().eq("id", id).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidatePath("/mantenimiento/costos");
  revalidatePath("/flota", "layout");
  return { ok: true };
}
