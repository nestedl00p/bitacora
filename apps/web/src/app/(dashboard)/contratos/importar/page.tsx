import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Notice, PageTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { Importer } from "./importer";

export const metadata: Metadata = { title: "Importar desde Excel" };

export default async function ImportPage() {
  const m = await requireMembership();
  const t = await getTranslations("import");
  const tk = await getTranslations("contracts");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const [{ data: policies }, { data: org }] = await Promise.all([
    supabase.from("billing_policies").select("id, name").eq("org_id", m.orgId).order("name"),
    supabase.from("orgs").select("default_policy_id, agents_enabled, plans(agents)").eq("id", m.orgId).single(),
  ]);
  return (
    <>
      <PageTitle back={{ href: "/contratos", label: tk("title") }}>{t("title")}</PageTitle>
      {m.role === "owner" ? (
        <Importer
          policies={policies ?? []}
          defaultPolicyId={org?.default_policy_id ?? null}
          timezone={m.timezone}
          assistant={!!org?.agents_enabled.includes("excel_import") && !!org.plans?.agents.includes("excel_import")}
        />
      ) : (
        <Notice tone="info">{tc("ownerOnly")}</Notice>
      )}
    </>
  );
}
