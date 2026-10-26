import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { ActionButton } from "@/components/action-button";
import { TransferForm } from "@/components/payment-forms";
import { Badge, Card, PageTitle, SectionTitle } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { centsToInput } from "@/lib/money";
import { loadHolders } from "@/lib/payments-data";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { deleteTransfer, saveTransfer } from "../../actions";

export const metadata: Metadata = { title: "Dinero enviado" };

export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("payments");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const [{ data: x }, holders] = await Promise.all([
    supabase.from("fund_transfers").select("*").eq("id", id).eq("org_id", m.orgId).maybeSingle(),
    loadHolders(supabase, m.orgId),
  ]);
  if (!x) notFound();
  const nowInput = isoToLocalInput(new Date(requestTime()).toISOString(), m.timezone);

  return (
    <>
      <PageTitle back={{ href: "/mantenimiento/pagos", label: t("title") }} action={x.source !== "company_account" ? <Badge tone="warn">{t("notCompany")}</Badge> : undefined}>
        {holders.label(x)} · {money(x.amount_cents)}
      </PageTitle>
      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          <p className="text-base font-semibold">{formatDateTime(x.sent_at, m.timezone)}</p>
          <p>{[t(`sources.${x.source}`), x.account, x.transaction_ref].filter(Boolean).join(" · ")}</p>
          {x.notes && <p className="pt-1">{x.notes}</p>}
        </Card>
        {m.role === "owner" && (
          <>
            <section>
              <SectionTitle>{tc("edit")}</SectionTitle>
              <Card>
                <TransferForm
                  action={saveTransfer.bind(null, x.id)}
                  holders={holders.options}
                  defaultAt={nowInput}
                  submitLabel={tc("save")}
                  values={{
                    sentAt: isoToLocalInput(x.sent_at, m.timezone),
                    amount: centsToInput(x.amount_cents),
                    holder: x.holder_user_id ? `user:${x.holder_user_id}` : `name:${x.holder_name}`,
                    source: x.source,
                    account: x.account ?? "",
                    transactionRef: x.transaction_ref ?? "",
                    notes: x.notes ?? "",
                  }}
                />
              </Card>
            </section>
            <ActionButton action={deleteTransfer.bind(null, x.id)} label={t("deleteTransfer")} variant="danger" confirm={tc("confirmDelete")} />
          </>
        )}
      </div>
    </>
  );
}
