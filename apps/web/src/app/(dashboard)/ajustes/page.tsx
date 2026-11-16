import { formatUsd } from "@bitacora/agents";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { ActionButton } from "@/components/action-button";
import { BillingTermsFields } from "@/components/billing-terms-fields";
import { Badge, Card, Chevron, Field, LinkButton, PageTitle, SectionTitle, Select } from "@/components/ui";
import { loadAgentOverview } from "@/lib/agents/usage";
import { formatDate } from "@/lib/format";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { requireMembership, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { addMember, removeMember, removePin, saveBillingDefaults, setFuelUnit, setPhotoCheck, setPin, setRole } from "./actions";

export const metadata: Metadata = { title: "Ajustes" };

const ROLES = ["owner", "staff", "mechanic", "operator"] as const;

/** The four roles, each with what it can do. */
function RoleSelect({ label, defaultValue, t }: { label: string; defaultValue: string; t: Awaited<ReturnType<typeof getTranslations<"settings">>> }) {
  return (
    <Select label={label} name="role" defaultValue={defaultValue} required>
      {ROLES.map((role) => (
        <option key={role} value={role}>
          {t(`roles.${role}`)}: {t(`roleHints.${role}`)}
        </option>
      ))}
    </Select>
  );
}

export default async function SettingsPage() {
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  const t = await getTranslations("settings");
  const tp = await getTranslations("policies");
  const tc = await getTranslations("common");
  const tb = await getTranslations("billing");
  const tf = await getTranslations("feedback");
  const supabase = await createClient();

  const [machines, members, policies, org, holidays] = await Promise.all([
    supabase.from("machines").select("id", { count: "exact", head: true }).eq("org_id", m.orgId).neq("status", "retired"),
    supabase.from("org_members").select("user_id, role, display_name, pin_set_at").eq("org_id", m.orgId).order("created_at"),
    supabase
      .from("billing_policies")
      .select("id, name, billing_policy_versions!billing_policies_org_id_current_version_id_fkey(version)")
      .eq("org_id", m.orgId)
      .order("name"),
    supabase.from("orgs").select("default_policy_id, photo_check, whatsapp_enabled, billing_cadence, payment_terms_days").eq("id", m.orgId).single(),
    supabase.from("holidays").select("date", { count: "exact", head: true }).eq("org_id", m.orgId),
  ]);

  const agents = await loadAgentOverview(supabase, m.orgId, m.timezone, m.plan.id);
  const limit = (n: number | null) => (n === null ? t("unlimited") : n);

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <div className="space-y-4">
        <Card className="space-y-1">
          <SectionTitle>{t("org")}</SectionTitle>
          <p className="text-lg font-bold">{m.orgName}</p>
          <p className="text-sm text-muted">
            {t("timezone")}: {m.timezone}
          </p>
        </Card>

        <Card className="space-y-1">
          <SectionTitle>{t("plan")}</SectionTitle>
          <p className="text-lg font-bold">{m.plan.name}</p>
          <p className="text-sm">{t("machinesUsed", { used: machines.count ?? 0, max: limit(m.plan.maxMachines) })}</p>
          <p className="text-sm">{t("usersUsed", { used: members.data?.length ?? 0, max: limit(m.plan.maxUsers) })}</p>
        </Card>

        {!MAINTENANCE_ONLY && org.data && (
          <Card className="space-y-2">
            <SectionTitle>{tb("terms.title")}</SectionTitle>
            <p className="text-sm font-medium">
              {tb("terms.summary", { cadence: tb(`cadence.${org.data.billing_cadence}`), days: org.data.payment_terms_days })}
            </p>
            <p className="text-sm text-muted">{tb("terms.settingsHint")}</p>
            {m.role === "owner" && (
              <ActionButton action={saveBillingDefaults} label={tc("save")}>
                <BillingTermsFields value={{ cadence: org.data.billing_cadence, termsDays: org.data.payment_terms_days }} />
              </ActionButton>
            )}
          </Card>
        )}

        {!MAINTENANCE_ONLY && (
          <>
            <Card className="space-y-2">
              <SectionTitle action={<LinkButton href="/ajustes/whatsapp">{t("whatsappManage")}</LinkButton>}>{t("whatsapp")}</SectionTitle>
              <p className="text-sm font-medium">{org.data?.whatsapp_enabled ? t("whatsappOn") : t("whatsappOff")}</p>
            </Card>

            <Card className="space-y-2">
              <SectionTitle action={<LinkButton href="/ajustes/asistentes">{t("agentsManage")}</LinkButton>}>{t("agents")}</SectionTitle>
              <p className="text-sm font-medium">
                {t("agentsSummary", {
                  on: agents.enabled.filter((a) => agents.planAgents.includes(a)).length,
                  available: agents.planAgents.length,
                  cost: formatUsd(agents.costMicrousd),
                })}
              </p>
            </Card>
          </>
        )}

        <Card className="space-y-2">
          <SectionTitle action={<LinkButton href="/comentarios">{tf("settingsLink")}</LinkButton>}>{tf("title")}</SectionTitle>
          <p className="text-sm text-muted">{tf("settingsHint")}</p>
        </Card>

        <Card className="space-y-2">
          <SectionTitle>{t("fuelUnit")}</SectionTitle>
          <p className="text-sm text-muted">{t("fuelUnitHint")}</p>
          <p className="text-sm font-medium">{t(`fuelUnits.${m.fuelUnit}`)}</p>
          {m.role === "owner" && (
            <ActionButton
              action={setFuelUnit.bind(null, m.fuelUnit === "gal" ? "l" : "gal")}
              label={t("useFuelUnit", { unit: t(`fuelUnits.${m.fuelUnit === "gal" ? "l" : "gal"}`) })}
            />
          )}
        </Card>

        <Card className="space-y-2">
          <SectionTitle>{t("photoCheck")}</SectionTitle>
          <p className="text-sm text-muted">{t("photoCheckHint")}</p>
          <p className="text-sm font-medium">{org.data?.photo_check ? t("photoCheckOn") : t("photoCheckOff")}</p>
          {m.role === "owner" && (
            <ActionButton
              action={setPhotoCheck.bind(null, !org.data?.photo_check)}
              label={org.data?.photo_check ? t("photoCheckOff").replace(/\.$/, "") : t("photoCheck")}
            />
          )}
        </Card>

        <Card>
          <SectionTitle>{t("members")}</SectionTitle>
          <p className="mb-2 text-sm text-muted">{t("pinIntro")}</p>
          <ul className="divide-y divide-border">
            {members.data?.map((member) => {
              const self = member.user_id === user.id;
              return (
                <li key={member.user_id} className="space-y-1 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      {member.display_name ?? "—"} {self && <span className="text-sm font-normal text-muted">{t("you")}</span>}
                    </span>
                    <Badge>{t(`roles.${member.role}`)}</Badge>
                  </div>
                  <p className="text-sm text-muted">
                    {member.pin_set_at ? t("pinSet", { date: formatDate(member.pin_set_at, m.timezone) }) : t("pinMissing")}
                  </p>
                  {(self || m.role === "owner") && (
                    <details className="group">
                      <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1 text-sm font-semibold text-accent hover:underline [&::-webkit-details-marker]:hidden">
                        {member.pin_set_at ? t("changePin") : t("setPin")}
                        <span aria-hidden className="transition-transform group-open:rotate-180">
                          ▾
                        </span>
                      </summary>
                      <div className="mt-2 flex flex-wrap items-start gap-3">
                        <ActionButton action={setPin.bind(null, member.user_id)} label={tc("save")} variant="primary">
                          <Field
                            label={t("pinLabel")}
                            name="pin"
                            type="password"
                            inputMode="numeric"
                            autoComplete="new-password"
                            pattern="\d{4,6}"
                            maxLength={6}
                            required
                            hint={t("pinHint")}
                          />
                        </ActionButton>
                        {member.pin_set_at && <ActionButton action={removePin.bind(null, member.user_id)} label={t("removePin")} variant="danger" />}
                      </div>
                    </details>
                  )}
                  {m.role === "owner" && !self && (
                    <details className="group">
                      <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1 text-sm font-semibold text-accent hover:underline [&::-webkit-details-marker]:hidden">
                        {t("changeRole")}
                        <span aria-hidden className="transition-transform group-open:rotate-180">
                          ▾
                        </span>
                      </summary>
                      <div className="mt-2 flex flex-wrap items-start gap-3">
                        <ActionButton action={setRole.bind(null, member.user_id)} label={t("saveRole")} variant="primary">
                          <RoleSelect label={t("memberRole")} defaultValue={member.role} t={t} />
                        </ActionButton>
                        <ActionButton
                          action={removeMember.bind(null, member.user_id)}
                          label={t("removeMember")}
                          variant="danger"
                          confirm={t("removeMemberConfirm", { name: member.display_name ?? "—" })}
                        />
                      </div>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
          {m.role === "owner" && (
            <details className="group mt-2 border-t border-border pt-3">
              <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1 font-semibold text-accent hover:underline [&::-webkit-details-marker]:hidden">
                {t("addMember")}
                <span aria-hidden className="transition-transform group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <ActionButton action={addMember} label={t("memberAdd")} variant="primary" className="mt-2">
                <Field label={t("memberName")} name="name" maxLength={80} required autoComplete="off" />
                <Field label={t("memberEmail")} name="email" type="email" required autoComplete="off" hint={t("memberAddHint")} />
                <RoleSelect label={t("memberRole")} defaultValue="mechanic" t={t} />
              </ActionButton>
            </details>
          )}
        </Card>

        {!MAINTENANCE_ONLY && (
          <>
            <Card>
              <SectionTitle action={m.role === "owner" && <LinkButton href="/ajustes/politicas/nueva">{tp("new")}</LinkButton>}>
                {t("policies")}
              </SectionTitle>
              <ul className="divide-y divide-border">
                {policies.data?.map((p) => (
                  <li key={p.id}>
                    <Link href={`/ajustes/politicas/${p.id}`} className="flex min-h-12 items-center justify-between gap-2 py-2 hover:text-accent">
                      <span className="font-semibold">
                        {p.name}{" "}
                        <span className="text-sm font-normal text-muted">
                          · {t("version", { version: p.billing_policy_versions?.version ?? 1 })}
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        {org.data?.default_policy_id === p.id && <Badge tone="good">{t("default")}</Badge>}
                        <Chevron className="size-5 text-muted/60" />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
    
            <Card>
              <SectionTitle>{t("holidays")}</SectionTitle>
              <p className="text-sm text-muted">{t("holidaysCount", { count: holidays.count ?? 0 })}</p>
            </Card>
          </>
        )}
      </div>
    </>
  );
}
