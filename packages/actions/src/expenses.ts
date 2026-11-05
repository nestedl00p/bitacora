import { z } from "zod";
import { type ActionResult, type Db, type Member, dbFail, fail } from "./core";
import { parseDollars } from "./money";
import { isFuture, localInputToIso } from "./time";

export const MONEY_SOURCES = ["company_account", "cash", "personal", "other"] as const;

/** "user:<uuid>" for a member, "name:<text>" for someone outside the app. */
export function holder(value: string | undefined, name: string | undefined): { holder_user_id: string | null; holder_name: string | null } | null {
  if (value?.startsWith("user:") && z.uuid().safeParse(value.slice(5)).success) return { holder_user_id: value.slice(5), holder_name: null };
  if (value === "name" && name?.trim()) return { holder_user_id: null, holder_name: name.trim().slice(0, 120) };
  return null;
}

export const SaveExpenseInput = z.object({
  /** Absent for a new expense. */
  id: z.uuid().optional(),
  paidAt: z.string(),
  amount: z.string(),
  paidWith: z.enum(["fund", "direct"]),
  holder: z.string().optional(),
  holderName: z.string().max(120).optional(),
  source: z.enum(MONEY_SOURCES).optional(),
  account: z.string().max(120).optional(),
  transactionRef: z.string().max(80).optional(),
  supplier: z.string().max(120).optional(),
  ccfNumber: z.string().max(40).optional(),
  supplierTaxId: z.string().max(40).optional(),
  /** What it paid for: "repair:<id>", "order:<id>", "fuel:<id>", "machine:<id>" or "general". */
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
 * Records or corrects an expense. Any member records one; others than owners correct only their
 * own (RLS). A fuel fill paid this way gets the amount as its cost when it had none. The receipt
 * is uploaded by the caller, with the id this returns.
 */
export async function saveExpense(db: Db, m: Member, input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = SaveExpenseInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const d = parsed.data;
  const at = localInputToIso(d.paidAt, m.timezone);
  if (!at) return fail("contracts.badDate");
  if (isFuture(at)) return fail("downtime.future");
  const amount = parseDollars(d.amount);
  if (!amount) return fail("payments.amountRequired");
  const who = d.paidWith === "fund" ? holder(d.holder, d.holderName) : { holder_user_id: null, holder_name: null };
  if (!who) return fail("payments.holderRequired");
  if (d.paidWith === "direct" && !d.source) return fail("payments.sourceRequired");
  const link = paidFor(d.paidFor);
  if (!link) return fail("common.invalid");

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
  const { data, error } = d.id
    ? await db.from("expenses").update(row).eq("id", d.id).eq("org_id", m.orgId).select("id")
    : await db.from("expenses").insert({ ...row, org_id: m.orgId }).select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("errors.forbidden");

  if (link.fuel_log_id) {
    await db.from("fuel_logs").update({ cost_cents: amount }).eq("id", link.fuel_log_id).eq("org_id", m.orgId).is("cost_cents", null);
  }
  return { ok: true, id: data[0]!.id };
}
