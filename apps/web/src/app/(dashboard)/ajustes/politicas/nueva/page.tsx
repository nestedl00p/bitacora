import { presetPolicy } from "@bitacora/billing";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { todayLocal } from "@/lib/time";
import { PolicyEditor } from "../policy-editor";

export const metadata: Metadata = { title: "Nueva política" };

export default async function NewPolicyPage() {
  const m = await requireMembership();
  const t = await getTranslations("policies");
  const ts = await getTranslations("settings");
  const supabase = await createClient();
  const { data: holidays } = await supabase.from("holidays").select("date").eq("org_id", m.orgId);
  return (
    <>
      <PageTitle back={{ href: "/ajustes", label: ts("title") }}>{t("new")}</PageTitle>
      <PolicyEditor
        policyId={null}
        initial={{ ...presetPolicy("mejor_tarifa"), name: "" }}
        nextVersion={1}
        timezone={m.timezone}
        today={todayLocal(m.timezone)}
        holidays={holidays?.map((h) => h.date) ?? []}
        readOnly={m.role !== "owner"}
      />
    </>
  );
}
