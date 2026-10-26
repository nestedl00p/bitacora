import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { loadHolders } from "@/lib/payments-data";
import { createClient } from "@/lib/supabase/server";
import { EXPENSE_COLUMNS, ExpenseRow } from "./expense-row";
import { LinkButton, SectionTitle } from "./ui";

const COLUMN = { repair: "maintenance_event_id", order: "part_order_id", fuel: "fuel_log_id" } as const;

/** The payments recorded for a repair or service, a parts order or a fuel fill, and a link to record one. */
export async function LinkedPayments({ kind, id, orgId, timezone }: { kind: keyof typeof COLUMN; id: string; orgId: string; timezone: string }) {
  const t = await getTranslations("payments");
  const supabase = await createClient();
  const [{ data: rows }, holders] = await Promise.all([
    supabase.from("expenses").select(EXPENSE_COLUMNS).eq("org_id", orgId).eq(COLUMN[kind], id).order("paid_at"),
    loadHolders(supabase, orgId),
  ]);
  const total = (rows ?? []).reduce((s, r) => s + r.amount_cents, 0);
  return (
    <section>
      <SectionTitle action={<LinkButton href={`/mantenimiento/pagos?para=${kind}:${id}#nuevo-gasto`}>{t("record")}</LinkButton>}>{t("payments")}</SectionTitle>
      {!rows?.length ? (
        <p className="text-sm text-muted">{t("noPaymentsFor")}</p>
      ) : (
        <>
          <ul className="space-y-2">
            {rows.map((e) => (
              <li key={e.id}>
                <ExpenseRow e={e} timezone={timezone} holderLabel={holders.label} />
              </li>
            ))}
          </ul>
          {rows.length > 1 && <p className="mt-2 text-right text-sm font-semibold">{t("paidTotal", { amount: money(total) })}</p>}
        </>
      )}
    </section>
  );
}
