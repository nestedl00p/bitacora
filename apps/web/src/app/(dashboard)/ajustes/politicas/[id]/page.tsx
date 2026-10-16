import { PolicySchema } from "@bitacora/billing";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { Badge, PageTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { todayLocal } from "@/lib/time";
import { makeDefaultPolicy } from "../actions";
import { PolicyEditor } from "../policy-editor";

export const metadata: Metadata = { title: "Política de cobro" };

export default async function PolicyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("policies");
  const ts = await getTranslations("settings");
  const supabase = await createClient();
  const [{ data: policy }, { data: org }, { data: holidays }, { count: inUse }] = await Promise.all([
    supabase
      .from("billing_policies")
      .select("id, name, billing_policy_versions!billing_policies_org_id_current_version_id_fkey(id, version, config)")
      .eq("id", id)
      .eq("org_id", m.orgId)
      .maybeSingle(),
    supabase.from("orgs").select("default_policy_id").eq("id", m.orgId).single(),
    supabase.from("holidays").select("date").eq("org_id", m.orgId),
    supabase
      .from("contracts")
      .select("id, billing_policy_versions!inner(policy_id)", { count: "exact", head: true })
      .eq("org_id", m.orgId)
      .eq("status", "active")
      .eq("billing_policy_versions.policy_id", id),
  ]);
  const current = policy?.billing_policy_versions;
  if (!policy || !current) notFound();
  const isDefault = org?.default_policy_id === policy.id;

  return (
    <>
      <PageTitle
        back={{ href: "/ajustes", label: ts("title") }}
        action={<Badge>{ts("version", { version: current.version })}</Badge>}
      >
        {policy.name}
      </PageTitle>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span className="text-sm text-muted">{t("inUse", { count: inUse ?? 0 })}</span>
        {isDefault ? (
          <Badge tone="good">{t("isDefault")}</Badge>
        ) : (
          m.role === "owner" && <ActionButton action={makeDefaultPolicy.bind(null, policy.id)} label={t("makeDefault")} />
        )}
      </div>
      <PolicyEditor
        key={current.id}
        policyId={policy.id}
        initial={PolicySchema.parse(current.config)}
        nextVersion={current.version + 1}
        timezone={m.timezone}
        today={todayLocal(m.timezone)}
        holidays={holidays?.map((h) => h.date) ?? []}
        readOnly={m.role !== "owner"}
      />
    </>
  );
}
