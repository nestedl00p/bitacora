import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { ContractRow } from "@/components/contract-row";
import { Card, LinkButton, SectionTitle } from "@/components/ui";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { appOrigin } from "@/lib/origin";
import { qrMatrix, qrPath, reporterUrl } from "@/lib/qr/code";
import { createClient } from "@/lib/supabase/server";
import { timedAll } from "@/lib/timing";
import { newQrCode, setRetired } from "../actions";
import { MachineForm } from "../machine-form";
import type { TabProps } from "./data";

/** The machine itself: its details, QR label, contracts, and retiring it. */
export async function MachineTab({ machine, m }: TabProps) {
  const t = await getTranslations("fleet");
  const supabase = await createClient();
  const [{ data: categories }, { data: links }, origin] = await timedAll("machine.maquina", [
    supabase.from("machine_categories").select("id, name").eq("org_id", m.orgId).order("name"),
    MAINTENANCE_ONLY
      ? Promise.resolve({ data: [] })
      : supabase
          .from("contract_machines")
          .select("contracts(id, status, start_at, end_at, reference, policy_snapshot, customers(name), contract_machines(machines(name)))")
          .eq("machine_id", machine.id),
    appOrigin(),
  ]);
  const contracts = [...new Map((links ?? []).flatMap((cm) => (cm.contracts ? [[cm.contracts.id, cm.contracts] as const] : []))).values()].sort((a, b) =>
    b.start_at.localeCompare(a.start_at),
  );
  const retired = machine.status === "retired";
  const url = reporterUrl(origin, machine.qr_token);
  const qr = qrMatrix(url);

  return (
    <div className="space-y-6">
      <MachineForm machine={machine} categories={categories ?? []} />

      {!retired && (
        <section>
          <SectionTitle>{t("qr")}</SectionTitle>
          <Card className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <svg
              viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}
              className="size-40 shrink-0 self-center rounded-xl border border-border bg-white p-2"
              role="img"
              aria-label={t("qr")}
              shapeRendering="crispEdges"
            >
              <path d={qrPath(qr)} fill="#000" />
            </svg>
            <div className="min-w-0 space-y-3 text-sm">
              <p className="text-muted">{t("qrHint")}</p>
              <p className="break-all rounded-lg bg-surface-raised px-2 py-1.5 font-mono text-xs">{url}</p>
              <div className="flex flex-wrap gap-2">
                <LinkButton href={`/flota/etiquetas?id=${machine.id}`} prefetch={false} target="_blank">
                  {t("labelPdf")}
                </LinkButton>
                <LinkButton href={`/m/${machine.qr_token}`} prefetch={false} target="_blank">
                  {t("openReporter")}
                </LinkButton>
              </div>
              {m.role === "owner" && <ActionButton action={newQrCode.bind(null, machine.id)} label={t("newQr")} confirm={t("newQrConfirm")} />}
            </div>
          </Card>
        </section>
      )}

      {!MAINTENANCE_ONLY && (
        <section>
          <SectionTitle>{t("history")}</SectionTitle>
          {contracts.length === 0 && <p className="text-sm text-muted">{t("noHistory")}</p>}
          <ul className="space-y-2">
            {contracts.map((c) => (
              <li key={c.id}>
                <ContractRow contract={c} timezone={m.timezone} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {retired ? (
        <ActionButton action={setRetired.bind(null, machine.id, false)} label={t("reactivate")} />
      ) : (
        machine.status === "available" && (
          <section className="space-y-2">
            <p className="text-sm text-muted">{t("retireHint")}</p>
            <ActionButton action={setRetired.bind(null, machine.id, true)} label={t("retire")} variant="danger" />
          </section>
        )
      )}
    </div>
  );
}
