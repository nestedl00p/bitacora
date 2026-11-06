"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import * as core from "@bitacora/actions";
import { holder, MONEY_SOURCES as SOURCES } from "@bitacora/actions";
import { SLACK_MS } from "@bitacora/actions/time";
import { type ActionState, dbFailure, failure, formValues, toState } from "@/lib/action";
import { parseDollars } from "@/lib/money";
import { requireMembership } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { localInputToIso } from "@/lib/time";

const RECEIPT_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
// Photos are shrunk in the browser; a PDF goes as it is, under the 4 MB server action limit.
const MAX_RECEIPT_BYTES = 3.5 * 1024 * 1024;

function revalidate() {
  revalidatePath("/mantenimiento", "layout");
  revalidatePath("/flota", "layout");
  revalidatePath("/atencion");
}

const TransferInput = z.object({
  sentAt: z.string(),
  amount: z.string(),
  holder: z.string(),
  holderName: z.string().max(120).optional(),
  source: z.enum(SOURCES),
  account: z.string().max(120).optional(),
  transactionRef: z.string().max(80).optional(),
  notes: z.string().max(1000).optional(),
});

/** Money sent to whoever is buying. Owners only (RLS). */
export async function saveTransfer(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const parsed = TransferInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const at = localInputToIso(parsed.data.sentAt, m.timezone);
  if (!at) return failure("contracts.badDate");
  if (Date.parse(at) > Date.now() + SLACK_MS) return failure("downtime.future");
  const amount = parseDollars(parsed.data.amount);
  if (!amount) return failure("payments.amountRequired");
  const who = holder(parsed.data.holder, parsed.data.holderName);
  if (!who) return failure("payments.holderRequired");
  const row = {
    sent_at: at,
    amount_cents: amount,
    ...who,
    source: parsed.data.source,
    account: parsed.data.account ?? null,
    transaction_ref: parsed.data.transactionRef ?? null,
    notes: parsed.data.notes ?? null,
  };
  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from("fund_transfers").update(row).eq("id", id).eq("org_id", m.orgId).select("id")
    : await supabase.from("fund_transfers").insert({ ...row, org_id: m.orgId }).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
}

export async function deleteTransfer(id: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase.from("fund_transfers").delete().eq("id", id).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  redirect("/mantenimiento/pagos");
}

/**
 * Records or corrects an expense (@bitacora/actions), then uploads its receipt. Any member records
 * one; others than owners correct only their own (RLS).
 */
export async function saveExpense(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const file = form.get("receipt");
  const receipt = file instanceof File && file.size > 0 ? file : null;
  if (receipt && (receipt.size > MAX_RECEIPT_BYTES || !RECEIPT_TYPES[receipt.type])) return failure("payments.badReceipt");

  const supabase = await createClient();
  const result = await core.run("saveExpense", supabase, m, { ...formValues(form), ...(id ? { id } : {}) });
  if (!result.ok) return toState(result);
  const expenseId = result.id;

  if (receipt) {
    // Uploaded with the service role: the row above was written as the member, under RLS.
    const path = `${m.orgId}/${expenseId}.${RECEIPT_TYPES[receipt.type]}`;
    const admin = createAdminClient();
    const upload = await admin.storage.from("receipts").upload(path, receipt, { contentType: receipt.type, upsert: true });
    if (upload.error) return failure("payments.receiptFailed");
    const { error: pathError } = await supabase.from("expenses").update({ receipt_path: path }).eq("id", expenseId).eq("org_id", m.orgId);
    if (pathError) return dbFailure(pathError);
  }

  revalidate();
  return { ok: true };
}

/** Owners only (RLS). */
export async function deleteExpense(id: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase.from("expenses").delete().eq("id", id).eq("org_id", m.orgId).select("id, receipt_path");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  if (data[0]!.receipt_path) await createAdminClient().storage.from("receipts").remove([data[0]!.receipt_path]);
  revalidate();
  redirect("/mantenimiento/pagos");
}
