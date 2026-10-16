"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { normalizePhone } from "@/lib/phone";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

const CustomerInput = z.object({
  id: z.uuid().optional(),
  name: z.string().min(1).max(160),
  phone: z.string().max(40).optional(),
  taxId: z.string().max(40).optional(),
  email: z.email().max(160).optional(),
  notes: z.string().max(2000).optional(),
});

export async function saveCustomer(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = CustomerInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const phone = normalizePhone(parsed.data.phone);
  if (phone === undefined) return failure("customers.badPhone");

  const row = {
    name: parsed.data.name,
    phone_whatsapp: phone,
    tax_id: parsed.data.taxId ?? null,
    email: parsed.data.email ?? null,
    notes: parsed.data.notes ?? null,
  };
  const supabase = await createClient();
  const { data, error } = parsed.data.id
    ? await supabase.from("customers").update(row).eq("id", parsed.data.id).eq("org_id", m.orgId).select("id").single()
    : await supabase.from("customers").insert({ ...row, org_id: m.orgId }).select("id").single();
  if (error) return dbFailure(error);

  revalidatePath("/clientes");
  redirect(`/clientes/${data.id}`);
}

export async function deleteCustomer(id: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase.from("customers").delete().eq("id", id).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidatePath("/clientes");
  redirect("/clientes");
}
