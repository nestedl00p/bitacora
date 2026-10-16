import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Badge, Card, LinkButton, PageTitle, SectionTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Ajustes" };

export default async function SettingsPage() {
  const m = await requireMembership();
  const t = await getTranslations("settings");
  const tp = await getTranslations("policies");
  const supabase = await createClient();

  const [machines, members, policies, org, holidays] = await Promise.all([
    supabase.from("machines").select("id", { count: "exact", head: true }).eq("org_id", m.orgId).neq("status", "retired"),
    supabase.from("org_members").select("user_id, role, display_name").eq("org_id", m.orgId).order("created_at"),
    supabase
      .from("billing_policies")
      .select("id, name, billing_policy_versions!billing_policies_org_id_current_version_id_fkey(version)")
      .eq("org_id", m.orgId)
      .order("name"),
    supabase.from("orgs").select("default_policy_id").eq("id", m.orgId).single(),
    supabase.from("holidays").select("date", { count: "exact", head: true }).eq("org_id", m.orgId),
  ]);

  const limit = (n: number | null) => (n === null ? t("unlimited") : n);

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <div className="space-y-4">
        <Card className="space-y-1">
          <h2 className="font-medium">{t("org")}</h2>
          <p>{m.orgName}</p>
          <p className="text-sm text-muted">
            {t("timezone")}: {m.timezone}
          </p>
        </Card>

        <Card className="space-y-1">
          <h2 className="font-medium">
            {t("plan")}: {m.plan.name}
          </h2>
          <p className="text-sm">{t("machinesUsed", { used: machines.count ?? 0, max: limit(m.plan.maxMachines) })}</p>
          <p className="text-sm">{t("usersUsed", { used: members.data?.length ?? 0, max: limit(m.plan.maxUsers) })}</p>
        </Card>

        <Card>
          <h2 className="mb-2 font-medium">{t("members")}</h2>
          <ul className="divide-y divide-border">
            {members.data?.map((member) => (
              <li key={member.user_id} className="flex items-center justify-between py-2">
                <span>{member.display_name ?? "—"}</span>
                <Badge>{t(`roles.${member.role}`)}</Badge>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <SectionTitle action={m.role === "owner" && <LinkButton href="/ajustes/politicas/nueva">{tp("new")}</LinkButton>}>
            {t("policies")}
          </SectionTitle>
          <ul className="divide-y divide-border">
            {policies.data?.map((p) => (
              <li key={p.id}>
                <Link href={`/ajustes/politicas/${p.id}`} className="flex items-center justify-between gap-2 py-2 hover:text-accent">
                  <span>
                    {p.name}{" "}
                    <span className="text-sm text-muted">
                      · {t("version", { version: p.billing_policy_versions?.version ?? 1 })}
                    </span>
                  </span>
                  {org.data?.default_policy_id === p.id && <Badge tone="good">{t("default")}</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <Card>
          <h2 className="font-medium">{t("holidays")}</h2>
          <p className="text-sm text-muted">{t("holidaysCount", { count: holidays.count ?? 0 })}</p>
        </Card>
      </div>
    </>
  );
}
