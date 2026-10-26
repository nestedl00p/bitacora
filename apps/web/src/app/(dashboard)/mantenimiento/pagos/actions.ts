"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { parseDollars } from "@/lib/money";
import { requireMembership } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { localInputToIso } from "@/lib/time";

const SLACK_MS = 60_000;
const SOURCES = ["company_account", "cash", "personal", "other"] as const;
const RECEIPT_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
// Photos are shrunk in the browser; a PDF goes as it is, under the 4 MB server action limit.
const MAX_RECEIPT_BYTES = 3.5 * 1024 * 1024;

function revalidate() {
  revalidatePath("/mantenimiento", "layout");
  revalidatePath("/flota", "layout");
  revalidatePath("/atencion");
}

/** "user:<uuid>" for a member, "name:<text>" for someone outside the app. */
function holder(value: string | undefined, name: string | undefined): { holder_user_id: string | null; holder_name: string | null } | null {
  if (value?.startsWith("user:") && z.uuid().safeParse(value.slice(5)).success) return { holder_user_id: value.slice(5), holder_name: null };
  if (value === "name" && name?.trim()) return { holder_user_id: null, holder_name: name.trim().slice(0, 120) };
  return null;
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

const ExpenseInput = z.object({
  paidAt: z.string(),
  amount: z.string(),
  paidWith: z.enum(["fund", "direct"]),
  holder: z.string().optional(),
  holderName: z.string().max(120).optional(),
  source: z.enum(SOURCES).optional(),
  account: z.string().max(120).optional(),
  transactionRef: z.string().max(80).optional(),
  supplier: z.string().max(120).optional(),
  ccfNumber: z.string().max(40).optional(),
  supplierTaxId: z.string().max(40).optional(),
  // What it paid for: "repair:<id>", "order:<id>", "fuel:<id>", "machine:<id>" or "general".
  paidFor: z.string(),
  notes: z.string().max(1000).optional(),
});

function paidFor(value: string) {
  const [kind, id] = value.split(":");
  const ok = id && z.uuid().safeParse(id).success;
  if (value === "general") return { maintenance_event_id: null, part_order_id: null, fuel_log_id: null, machine_id: null };
  if (!ok) return null;
  return {
    maintenance_event_id: kind === "repair" ? id : null,
    part_order_id: kind === "order" ? id : null,
    fuel_log_id: kind === "fuel" ? id : null,
    machine_id: kind === "machine" ? id : null,
  };
}

/**
 * Records or corrects an expense, with its receipt. Any member records one; staff correct only
 * their own (RLS). A fuel fill paid this way gets the amount as its cost when it had none.
 */
export async function saveExpense(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = ExpenseInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const d = parsed.data;
  const at = localInputToIso(d.paidAt, m.timezone);
  if (!at) return failure("contracts.badDate");
  if (Date.parse(at) > Date.now() + SLACK_MS) return failure("downtime.future");
  const amount = parseDollars(d.amount);
  if (!amount) return failure("payments.amountRequired");
  const who = d.paidWith === "fund" ? holder(d.holder, d.holderName) : { holder_user_id: null, holder_name: null };
  if (!who) return failure("payments.holderRequired");
  if (d.paidWith === "direct" && !d.source) return failure("payments.sourceRequired");
  const link = paidFor(d.paidFor);
  if (!link) return failure("common.invalid");

  const file = form.get("receipt");
  const receipt = file instanceof File && file.size > 0 ? file : null;
  if (receipt && (receipt.size > MAX_RECEIPT_BYTES || !RECEIPT_TYPES[receipt.type])) return failure("payments.badReceipt");

  const row = {
    paid_at: at,
    amount_cents: amount,
    paid_with: d.paidWith,
    ...who,
    source: d.paidWith === "direct" ? d.source! : null,
    account: d.paidWith === "direct" ? (d.account ?? null) : null,
    transaction_ref: d.paidWith === "direct" ? (d.transactionRef ?? null) : null,
    supplier: d.supplier ?? null,
    ccf_number: d.ccfNumber ?? null,
    supplier_tax_id: d.supplierTaxId ?? null,
    ...link,
    notes: d.notes ?? null,
  };
  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from("expenses").update(row).eq("id", id).eq("org_id", m.orgId).select("id")
    : await supabase.from("expenses").insert({ ...row, org_id: m.orgId }).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  const expenseId = data[0]!.id;

  if (receipt) {
    // Uploaded with the service role: the row above was written as the member, under RLS.
    const path = `${m.orgId}/${expenseId}.${RECEIPT_TYPES[receipt.type]}`;
    const admin = createAdminClient();
    const upload = await admin.storage.from("receipts").upload(path, receipt, { contentType: receipt.type, upsert: true });
    if (upload.error) return failure("payments.receiptFailed");
    const { error: pathError } = await supabase.from("expenses").update({ receipt_path: path }).eq("id", expenseId).eq("org_id", m.orgId);
    if (pathError) return dbFailure(pathError);
  }
  if (link.fuel_log_id) {
    await supabase.from("fuel_logs").update({ cost_cents: amount }).eq("id", link.fuel_log_id).eq("org_id", m.orgId).is("cost_cents", null);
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
