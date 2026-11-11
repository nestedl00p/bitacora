import { money } from "@bitacora/billing";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ActionButton } from "@/components/action-button";
import { ActionForm } from "@/components/action-form";
import { Badge, Card, Disclosure, Field, Notice, PageTitle, SectionTitle, Select, TextArea } from "@/components/ui";
import { requireAdmin } from "@/lib/admin";
import { byPrice, MANUAL_STEPS, type ManualStep, MEMBER_ROLES, NO_STATS, setupProgress, STAGE_TONE, stageOf, TIMEZONES, usage } from "@/lib/backoffice";
import { formatDate, formatDateTime } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/admin";
import { accessLink, addClientMember, removeClientMember, saveNotes, setMilestone, setSuspended, updateClient } from "../../actions";
import { AccessLink } from "./access-link";

export const metadata: Metadata = { title: "Cliente" };

const TZ = "America/El_Salvador";

export default async function AdminClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ alta?: string }>;
}) {
  await requireAdmin();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { alta } = await searchParams;
  const t = await getTranslations("backoffice");
  const ts = await getTranslations("settings");
  const tc = await getTranslations("common");

  const db = createAdminClient();
  const [{ data: org }, { data: allStats }, { data: members }, { data: plans }, { data: extras }] = await Promise.all([
    db.from("orgs").select("id, name, created_at, suspended_at, timezone, fuel_unit, plan_id, plans(name, price_cents, max_machines, max_users)").eq("id", id).maybeSingle(),
    db.rpc("admin_org_stats"),
    db.rpc("admin_org_members", { p_org: id }),
    db.from("plans").select("id, name, price_cents"),
    db.rpc("admin_org_backoffice", { p_org: id }),
  ]);
  if (!org) notFound();
  const extra = extras?.[0];

  const row = allStats?.find((s) => s.org_id === id);
  const stats = row
    ? {
        activeMachines: row.active_machines,
        members: row.members,
        ownersSignedIn: row.owners_signed_in,
        contracts: row.contracts,
        fieldReports: row.field_reports,
        lastActivityAt: row.last_activity_at,
      }
    : NO_STATS;
  const stage = stageOf(stats, org.suspended_at);
  const milestoneAt: Record<ManualStep, string | null> = {
    labels: extra?.labels_delivered_at ?? null,
    setupFee: extra?.setup_fee_paid_at ?? null,
  };
  const steps = setupProgress(stats, { labelsDeliveredAt: milestoneAt.labels, setupFeePaidAt: milestoneAt.setupFee });
  const doneCount = steps.filter((s) => s.done).length;
  const machines = usage(stats.activeMachines, org.plans?.max_machines ?? null);
  const users = usage(stats.members, org.plans?.max_users ?? null);
  const timezones = TIMEZONES.includes(org.timezone as (typeof TIMEZONES)[number]) ? TIMEZONES : [org.timezone, ...TIMEZONES];
  const people = members ?? [];

  const facts = [
    { label: t("cols.plan"), value: `${org.plans?.name} · ${money(org.plans?.price_cents ?? 0)}` },
    { label: t("cols.machines"), value: machines.text, over: machines.over },
    { label: t("cols.users"), value: users.text, over: users.over },
    { label: t("cols.lastActivity"), value: stats.lastActivityAt ? formatDate(stats.lastActivityAt, TZ) : t("never") },
  ];

  return (
    <div className="space-y-6">
      <div>
        <PageTitle back={{ href: "/admin", label: t("title") }} action={<Badge tone={STAGE_TONE[stage]}>{t(`stages.${stage}`)}</Badge>}>
          {org.name}
        </PageTitle>
        <p className="-mt-3 text-sm text-muted">
          {t("since", { date: formatDate(org.created_at, TZ) })}
          {extra?.created_by && ` · ${t("createdBy", { who: extra.created_by.replace(/^admin:/, "") })}`}
        </p>
      </div>

      {alta === "invitada" && <Notice tone="good">{t("onboard.doneInvited")}</Notice>}
      {alta === "agregada" && <Notice tone="good">{t("onboard.doneExisting")}</Notice>}
      {org.suspended_at && <Notice tone="bad">{t("access.suspendedSince", { date: formatDate(org.suspended_at, TZ) })}</Notice>}
      {(machines.over || users.over) && <Notice>{t("overPlan")}</Notice>}

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {facts.map((f) => (
          <Card key={f.label} className="p-3.5">
            <dt className="text-xs font-bold uppercase tracking-wider text-muted">{f.label}</dt>
            <dd className={`mt-1 text-lg font-bold tabular-nums tracking-tight ${f.over ? "text-bad" : ""}`}>{f.value}</dd>
          </Card>
        ))}
      </dl>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <section>
            <SectionTitle>{t("setup.title", { done: doneCount, total: steps.length })}</SectionTitle>
            <Card className="p-0">
              <ul className="divide-y divide-border">
                {steps.map(({ step, done }) => {
                  const manual = (MANUAL_STEPS as readonly string[]).includes(step);
                  const at = manual ? milestoneAt[step as ManualStep] : null;
                  return (
                    <li key={step} className="flex items-center gap-3 px-4 py-3">
                      <span
                        aria-hidden
                        className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-black ${
                          done ? "bg-good text-background" : "border-2 border-border-strong/60 text-transparent"
                        }`}
                      >
                        ✓
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold">
                          {t(`setup.steps.${step}`)}
                          <span className="sr-only"> — {done ? t("setup.done") : t("setup.pending")}</span>
                        </p>
                        <p className="text-xs text-muted">{at ? t("setup.markedOn", { date: formatDate(at, TZ) }) : t(`setup.hints.${step}`)}</p>
                      </div>
                      {manual && (
                        <ActionButton
                          action={setMilestone.bind(null, id, step, !done)}
                          label={done ? t("setup.unmark") : t("setup.mark")}
                          variant="secondary"
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          </section>

          <section>
            <SectionTitle>{t("members.title", { count: people.length })}</SectionTitle>
            <Card className="p-0">
              <ul className="divide-y divide-border">
                {people.map((m) => (
                  <li key={m.user_id} className="space-y-2 px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold">
                          {m.display_name ?? m.email} <span className="font-medium text-muted">· {ts(`roles.${m.role}`)}</span>
                        </p>
                        <p className="truncate text-sm text-muted">{m.email}</p>
                      </div>
                      {m.last_sign_in_at ? (
                        <span className="text-xs text-muted">{t("members.lastSeen", { date: formatDateTime(m.last_sign_in_at, TZ) })}</span>
                      ) : (
                        <Badge tone="info">{t("members.pending")}</Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap items-start gap-2">
                      {!m.last_sign_in_at && <AccessLink action={accessLink.bind(null, id, m.user_id)} />}
                      <ActionButton
                        action={removeClientMember.bind(null, id, m.user_id)}
                        label={ts("removeMember")}
                        confirm={ts("removeMemberConfirm", { name: m.display_name ?? m.email ?? "" })}
                        variant="danger"
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
            <Disclosure summary={ts("addMember")} className="mt-2">
              <ActionForm action={addClientMember.bind(null, id)} submitLabel={ts("memberAdd")} reset>
                <Field label={ts("memberName")} name="name" required maxLength={80} autoComplete="off" />
                <Field label={ts("memberEmail")} name="email" type="email" required autoComplete="off" hint={ts("memberAddHint")} />
                <Select label={ts("memberRole")} name="role" defaultValue="staff">
                  {MEMBER_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ts(`roles.${r}`)}
                    </option>
                  ))}
                </Select>
              </ActionForm>
            </Disclosure>
          </section>
        </div>

        <div className="space-y-6">
          <section>
            <SectionTitle>{t("details.title")}</SectionTitle>
            <Card>
              <ActionForm action={updateClient.bind(null, id)} submitLabel={tc("save")}>
                <Field label={t("fields.orgName")} name="orgName" defaultValue={org.name} required maxLength={120} autoComplete="off" />
                <Select label={t("fields.plan")} name="plan" defaultValue={org.plan_id} hint={t("details.planHint")}>
                  {byPrice(plans ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {money(p.price_cents)}
                    </option>
                  ))}
                </Select>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select label={t("fields.timezone")} name="timezone" defaultValue={org.timezone}>
                    {timezones.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz.replace("America/", "").replaceAll("_", " ")}
                      </option>
                    ))}
                  </Select>
                  <Select label={t("fields.fuelUnit")} name="fuelUnit" defaultValue={org.fuel_unit}>
                    <option value="l">{t("fuel.l")}</option>
                    <option value="gal">{t("fuel.gal")}</option>
                  </Select>
                </div>
              </ActionForm>
            </Card>
          </section>

          <section>
            <SectionTitle>{t("notes.title")}</SectionTitle>
            <Card>
              <ActionForm action={saveNotes.bind(null, id)} submitLabel={tc("save")} variant="secondary">
                <Field label={t("fields.contactPhone")} name="contactPhone" type="tel" defaultValue={extra?.contact_phone ?? ""} maxLength={40} autoComplete="off" />
                <TextArea label={t("fields.notes")} name="notes" defaultValue={extra?.notes ?? ""} maxLength={4000} rows={4} hint={t("notesHint")} />
              </ActionForm>
            </Card>
          </section>

          <section>
            <SectionTitle>{t("access.title")}</SectionTitle>
            <Card className="space-y-3">
              <p className="text-sm text-muted">{org.suspended_at ? t("access.restoreHint") : t("access.suspendHint")}</p>
              {org.suspended_at ? (
                <ActionButton action={setSuspended.bind(null, id, false)} label={t("access.restore")} variant="primary" />
              ) : (
                <ActionButton
                  action={setSuspended.bind(null, id, true)}
                  label={t("access.suspend")}
                  confirm={t("access.suspendConfirm", { name: org.name })}
                  variant="danger"
                />
              )}
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}
