import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { ContractRow } from "@/components/contract-row";
import { Badge, PageTitle, SectionTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { setRetired } from "../actions";
import { MachineForm } from "../machine-form";

export const metadata: Metadata = { title: "Máquina" };

const TONE = { available: "good", rented: "neutral", down: "bad", retired: "neutral" } as const;

export default async function MachinePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("fleet");
  const supabase = await createClient();
  const [{ data: machine }, { data: categories }] = await Promise.all([
    supabase
      .from("machines")
      .select(
        "id, name, serial, status, category_id, contract_machines(contracts(id, status, start_at, end_at, reference, policy_snapshot, customers(name), contract_machines(machines(name))))",
      )
      .eq("id", id)
      .eq("org_id", m.orgId)
      .maybeSingle(),
    supabase.from("machine_categories").select("id, name").eq("org_id", m.orgId).order("name"),
  ]);
  if (!machine) notFound();

  const contracts = [
    ...new Map(machine.contract_machines.flatMap((cm) => (cm.contracts ? [[cm.contracts.id, cm.contracts] as const] : []))).values(),
  ].sort((a, b) => b.start_at.localeCompare(a.start_at));
  const retired = machine.status === "retired";

  return (
    <>
      <PageTitle back={{ href: "/flota", label: t("title") }} action={<Badge tone={TONE[machine.status]}>{t(`status.${machine.status}`)}</Badge>}>
        {machine.name}
      </PageTitle>
      <div className="space-y-6">
        <MachineForm machine={machine} categories={categories ?? []} />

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
    </>
  );
}
