"use server";

import { RateOverridesSchema } from "@bitacora/billing";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { parseDollars } from "@/lib/money";
import { normalizePhone } from "@/lib/phone";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { localInputToIso } from "@/lib/time";

const TIERS = ["hour", "day", "week", "month"] as const;
const RateText = z.object({ hour: z.string(), day: z.string(), week: z.string(), month: z.string() }).partial();

/** Dollar strings → validated rate overrides in cents; null when none were given, undefined when unreadable. */
function rateOverrides(text: z.infer<typeof RateText> | undefined): Record<string, number> | null | undefined {
  const out: Record<string, number> = {};
  for (const k of TIERS) {
    const cents = parseDollars(text?.[k]);
    if (cents === undefined) return undefined;
    if (cents) out[k] = cents;
  }
  if (Object.keys(out).length === 0) return null;
  return RateOverridesSchema.parse(out);
}

const MachineLine = z.object({ machineId: z.uuid(), onRent: z.string().optional(), rates: RateText.optional() });

const ContractInput = z.object({
  customerId: z.uuid().optional(),
  newCustomerName: z.string().max(160).optional(),
  newCustomerPhone: z.string().max(40).optional(),
  start: z.string(),
  end: z.string().optional(),
  policyId: z.uuid().optional(),
  reference: z.string().max(40).optional(),
  notes: z.string().max(2000).optional(),
  sign: z.literal("on").optional(),
  machines: z.string(),
  // Blank keeps the org's.
  cadence: z.enum(["monthly", "semimonthly", "weekly", "contract_end"]).optional(),
  terms: z.coerce.number().int().min(0).max(180).optional(),
});

export async function createContract(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = ContractInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const input = parsed.data;

  let raw: unknown;
  try {
    raw = JSON.parse(input.machines);
  } catch {
    return failure("common.invalid");
  }
  const lines = z.array(MachineLine).safeParse(raw);
  if (!lines.success || lines.data.length === 0) return failure("contracts.pickAtLeastOne");
  if (new Set(lines.data.map((l) => l.machineId)).size !== lines.data.length) return failure("contracts.duplicateMachine");

  const start = localInputToIso(input.start, m.timezone);
  const end = input.end ? localInputToIso(input.end, m.timezone) : null;
  if (!start || (input.end && !end)) return failure("contracts.badDate");
  if (end && end <= start) return failure("contracts.endBeforeStart");

  const machines = [];
  for (const l of lines.data) {
    const onRent = l.onRent ? localInputToIso(l.onRent, m.timezone) : start;
    if (!onRent || onRent < start || (end && onRent >= end)) return failure("contracts.badDate");
    const rates = rateOverrides(l.rates);
    if (rates === undefined) return failure("common.invalid");
    machines.push({ machine_id: l.machineId, on_rent_at: onRent, rate_overrides: rates });
  }

  let customer: Record<string, unknown>;
  if (input.customerId) customer = { customer_id: input.customerId };
  else {
    if (!input.newCustomerName) return failure("contracts.pickCustomer");
    const phone = normalizePhone(input.newCustomerPhone);
    if (phone === undefined) return failure("customers.badPhone");
    customer = { customer: { name: input.newCustomerName, phone_whatsapp: phone } };
  }

  const supabase = await createClient();
  const { data: id, error } = await supabase.rpc("create_contract", {
    p_org: m.orgId,
    p: {
      ...customer,
      policy_id: input.policyId ?? null,
      start_at: start,
      end_at: end,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      sign: input.sign === "on",
      billing_cadence: input.cadence ?? null,
      payment_terms_days: input.terms ?? null,
      machines,
    },
  });
  if (error) return dbFailure(error);
  revalidatePath("/", "layout");
  redirect(`/contratos/${id}`);
}

async function done(contractId: string, error: Parameters<typeof dbFailure>[0] | null): Promise<ActionState> {
  if (error) return dbFailure(error);
  revalidatePath("/", "layout");
  revalidatePath(`/contratos/${contractId}`);
  return { ok: true };
}

export async function signContract(contractId: string): Promise<ActionState> {
  await requireMembership();
  const supabase = await createClient();
  const { error } = await supabase.rpc("sign_contract", { p_contract: contractId });
  return done(contractId, error);
}

/** Drafts are cancelled rather than deleted, so their history stays in the audit log. */
export async function cancelContract(contractId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contracts")
    .update({ status: "cancelled" })
    .eq("id", contractId)
    .eq("org_id", m.orgId)
    .eq("status", "draft")
    .select("id");
  if (!error && !data.length) return failure("errors.notDraft");
  return done(contractId, error);
}

export async function closeContract(contractId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const at = localInputToIso(String(form.get("at") ?? ""), m.timezone);
  if (!at) return failure("contracts.badDate");
  const supabase = await createClient();
  const { error } = await supabase.rpc("close_contract", { p_contract: contractId, p_end_at: at });
  return done(contractId, error);
}

/** Takes one machine off rent. */
export async function returnMachine(contractId: string, rowId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const at = localInputToIso(String(form.get("at") ?? ""), m.timezone);
  if (!at) return failure("contracts.badDate");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contract_machines")
    .update({ off_rent_at: at })
    .eq("id", rowId)
    .eq("contract_id", contractId)
    .eq("org_id", m.orgId)
    .select("id");
  if (!error && !data.length) return failure("errors.forbidden");
  if (error?.code === "23514") return failure("contracts.endBeforeStart");
  return done(contractId, error);
}

const AddMachine = z.object({ machineId: z.uuid(), onRent: z.string(), replaces: z.uuid().optional() });

export async function addMachine(contractId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = AddMachine.safeParse(formValues(form));
  if (!parsed.success) return failure("contracts.pickAtLeastOne");
  const onRent = localInputToIso(parsed.data.onRent, m.timezone);
  if (!onRent) return failure("contracts.badDate");
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_contract_machine", {
    p_contract: contractId,
    p_machine: parsed.data.machineId,
    p_on_rent: onRent,
    ...(parsed.data.replaces ? { p_replaces: parsed.data.replaces } : {}),
  });
  return done(contractId, error);
}

const KINDS = ["delivery", "pickup", "operator", "fuel"] as const;
const ExtraInput = z.object({
  code: z.string().min(1).max(40),
  label: z.string().min(1).max(120),
  unit: z.enum(["flat", "per_day", "per_unit"]),
  quantity: z.coerce.number().positive().max(100000).optional(),
  price: z.string(),
  at: z.string().optional(),
  machineId: z.uuid().optional(),
});

export async function addExtra(contractId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = ExtraInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const x = parsed.data;
  const price = parseDollars(x.price);
  if (price === undefined || price === null) return failure("common.invalid");
  const at = x.at ? localInputToIso(x.at, m.timezone) : null;
  if (x.at && !at) return failure("contracts.badDate");

  const supabase = await createClient();
  const { error } = await supabase.from("extras").insert({
    org_id: m.orgId,
    contract_id: contractId,
    machine_id: x.machineId ?? null,
    kind: (KINDS as readonly string[]).includes(x.code) ? (x.code as (typeof KINDS)[number]) : "other",
    code: x.code,
    label: x.label,
    unit: x.unit,
    quantity: x.unit === "per_day" ? null : (x.quantity ?? 1),
    unit_price_cents: price,
    // One-off charges bill in the period that contains this date (today unless given).
    charged_at: x.unit === "per_day" ? null : (at ?? new Date().toISOString()),
  });
  return done(contractId, error);
}

export async function deleteExtra(contractId: string, extraId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase.from("extras").delete().eq("id", extraId).eq("org_id", m.orgId).select("id");
  if (!error && !data.length) return failure("errors.forbidden");
  return done(contractId, error);
}
