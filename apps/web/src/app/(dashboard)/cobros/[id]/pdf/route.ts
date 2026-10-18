import type { NextRequest } from "next/server";
import { getTranslations } from "next-intl/server";
import { billLabels } from "@/components/bill-table";
import { runDates } from "@/lib/billing/period";
import { runPdf } from "@/lib/billing/pdf";
import { loadRunDetail } from "@/lib/billing/run-data";
import { formatDate, formatLocalDate } from "@/lib/format";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/** The billing summary of one run as a PDF, for the customer or the accountant. */
export async function GET(_request: NextRequest, ctx: RouteContext<"/cobros/[id]/pdf">) {
  const { id } = await ctx.params;
  const m = await requireMembership();
  const supabase = await createClient();
  const run = await loadRunDetail(supabase, m.orgId, id);
  if (!run) return new Response("Not found", { status: 404 });

  const tb = await getTranslations("contracts.bill");
  const tp = await getTranslations("billing.payments");
  const { from, to } = runDates(run.period_start, run.period_end, m.timezone);
  const pdf = await runPdf({
    orgName: m.orgName,
    status: run.status,
    number: run.number,
    customer: run.contracts?.customers?.name ?? "",
    taxId: run.contracts?.customers?.tax_id ?? null,
    contractRef: run.contracts?.reference ?? null,
    period: `${formatLocalDate(from, m.timezone)} – ${formatLocalDate(to, m.timezone)}`,
    issuedOn: run.issued_at ? formatDate(run.issued_at, m.timezone) : null,
    dueOn: run.due_on ? formatLocalDate(run.due_on, m.timezone) : null,
    result: run.result,
    taxLabel: billLabels(tb, run.result).tax,
    payments: run.payments.map((p) => ({
      date: formatDate(p.paid_at, m.timezone),
      method: tp(`methods.${p.method}`),
      reference: p.reference,
      amountCents: p.amount_cents,
    })),
    paidCents: run.paidCents,
    outstandingCents: run.outstandingCents,
    voidReason: run.void_reason,
  });
  const name = `${run.number ? `cobro-${run.number}` : "borrador"}-${run.contracts?.customers?.name ?? ""}`;
  return new Response(new Blob([pdf as BlobPart], { type: "application/pdf" }), {
    headers: {
      "Content-Disposition": `inline; filename="${name.normalize("NFD").replace(/[^\w.-]+/g, "-")}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
