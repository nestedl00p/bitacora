import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { ContractForm } from "../contract-form";

export const metadata: Metadata = { title: "Nuevo contrato" };

export default async function NewContractPage({ searchParams }: { searchParams: Promise<{ cliente?: string }> }) {
  const { cliente } = await searchParams;
  const m = await requireMembership();
  const t = await getTranslations("contracts");
  const supabase = await createClient();
  const [{ data: customers }, { data: machines }, { data: policies }, { data: org }] = await Promise.all([
    supabase.from("customers").select("id, name").eq("org_id", m.orgId).order("name"),
    supabase.from("machines").select("id, name, status, machine_categories(name)").eq("org_id", m.orgId).neq("status", "retired").order("name"),
    supabase.from("billing_policies").select("id, name").eq("org_id", m.orgId).order("name"),
    supabase.from("orgs").select("default_policy_id, billing_cadence, payment_terms_days").eq("id", m.orgId).single(),
  ]);

  // Today at 07:00 local, a typical start of the working day.
  const start = `${isoToLocalInput(new Date().toISOString(), m.timezone).slice(0, 10)}T07:00`;

  return (
    <>
      <PageTitle back={{ href: "/contratos", label: t("title") }}>{t("new")}</PageTitle>
      <ContractForm
        customers={customers ?? []}
        machines={(machines ?? []).map((x) => ({ id: x.id, name: x.name, status: x.status, category: x.machine_categories?.name ?? null }))}
        policies={policies ?? []}
        defaultPolicyId={org?.default_policy_id ?? null}
        defaultStart={start}
        defaultCustomerId={customers?.some((c) => c.id === cliente) ? cliente : undefined}
        orgTerms={{ cadence: org?.billing_cadence ?? "monthly", termsDays: org?.payment_terms_days ?? 7 }}
      />
    </>
  );
}
