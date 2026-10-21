import type { BillingInputRaw, BillingResult } from "@bitacora/billing";
import type { NextRequest } from "next/server";
import { linesCsv, type RunExportRow, runsCsv } from "@/lib/billing/export";
import { runDates } from "@/lib/billing/period";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { addDays, isLocalDate, isoToLocalDate, wallToIso } from "@/lib/time";

/** CSV of issued and voided runs whose period starts between ?desde and ?hasta (local dates, inclusive). */
export async function GET(request: NextRequest) {
  const m = await requireMembership();
  const q = request.nextUrl.searchParams;
  const from = q.get("desde");
  const to = q.get("hasta");
  if (!isLocalDate(from) || !isLocalDate(to) || to < from) return new Response("Fechas no válidas", { status: 400 });
  const detail = q.get("detalle") === "lineas";

  const supabase = await createClient();
  const [runs, balances] = await Promise.all([
    supabase
      .from("billing_runs")
      .select("id, number, status, period_start, period_end, input, result, due_on, issued_at, void_reason, contracts(reference, customers(name, tax_id))")
      .eq("org_id", m.orgId)
      .in("status", ["issued", "void"])
      .gte("period_start", wallToIso(from, "00:00", m.timezone))
      .lt("period_start", wallToIso(addDays(to, 1), "00:00", m.timezone))
      .order("number"),
    supabase.from("billing_run_balances").select("billing_run_id, paid_cents, outstanding_cents").eq("org_id", m.orgId),
  ]);
  if (runs.error || balances.error) return new Response((runs.error ?? balances.error)!.message, { status: 500 });
  const balance = new Map(balances.data.map((b) => [b.billing_run_id!, b]));

  const rows: RunExportRow[] = runs.data.map((r) => ({
    number: r.number,
    status: r.status,
    customer: r.contracts?.customers?.name ?? "",
    taxId: r.contracts?.customers?.tax_id ?? null,
    contractRef: r.contracts?.reference ?? null,
    ...runDates(r.period_start, r.period_end, m.timezone),
    issuedOn: r.issued_at ? isoToLocalDate(r.issued_at, m.timezone) : null,
    dueOn: r.due_on,
    result: r.result as unknown as BillingResult,
    paidCents: balance.get(r.id)?.paid_cents ?? 0,
    outstandingCents: balance.get(r.id)?.outstanding_cents ?? 0,
    voidReason: r.void_reason,
    machineNames: Object.fromEntries(((r.input as BillingInputRaw | null)?.machines ?? []).map((x) => [x.machineId, x.name ?? x.machineId])),
  }));

  const file = `cobros-${detail ? "lineas-" : ""}${from}-a-${to}.csv`;
  return new Response(detail ? linesCsv(rows) : runsCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
