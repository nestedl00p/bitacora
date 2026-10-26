import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { DowntimeForm } from "@/components/downtime-form";
import { CONFIRMATION_TONE } from "@/components/downtime-row";
import { MESSAGE_COLUMNS, MessageList, type MessageSummary } from "@/components/message-list";
import { Badge, Card, Field, Notice, PageTitle, SectionTitle } from "@/components/ui";
import { formatDateTime, formatDuration } from "@/lib/format";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { appOrigin } from "@/lib/origin";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { closeDowntime, deleteDowntime, updateDowntime } from "../actions";

export const metadata: Metadata = { title: "Paro" };

/** An offline report counts as late when it reached the server this long after it happened. */
const LATE_MS = 10 * 60_000;

export default async function DowntimePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("downtime");
  const tc = await getTranslations("common");
  const supabase = await createClient();

  const [{ data: e }, { data: members }, { data: history }, { data: messages }, appUrl] = await Promise.all([
    supabase
      .from("downtime_events")
      .select(
        "id, machine_id, started_at, ended_at, received_at, ended_received_at, reason_code, reported_by, ended_by, source, customer_status, customer_replied_at, customer_note, notes, photo_path, machines(name), contracts(id, reference, customers(name, phone_whatsapp))",
      )
      .eq("id", id)
      .eq("org_id", m.orgId)
      .maybeSingle(),
    supabase.from("org_members").select("user_id, display_name").eq("org_id", m.orgId),
    supabase
      .from("audit_log")
      .select("id, actor, action, diff, at")
      .eq("org_id", m.orgId)
      .eq("entity", "downtime_events")
      .eq("entity_id", id)
      .order("at"),
    supabase.from("notifications").select(MESSAGE_COLUMNS).eq("org_id", m.orgId).eq("related_id", id).order("created_at", { ascending: false }),
    appOrigin(),
  ]);
  if (!e) notFound();

  const photo = e.photo_path ? (await supabase.storage.from("downtime-photos").createSignedUrl(e.photo_path, 3600)).data?.signedUrl : null;
  const name = (userId: string | null) => members?.find((x) => x.user_id === userId)?.display_name ?? t("someone");
  const actorName = (actor: string) =>
    actor.startsWith("user:")
      ? name(actor.slice(5))
      : actor === "whatsapp:auto_confirm"
        ? t("autoConfirmActor")
        : actor.startsWith("whatsapp:")
          ? t("whatsappActor")
          : t("system");
  const now = requestTime();
  const nowInput = isoToLocalInput(new Date(now).toISOString(), m.timezone);
  const late = (happened: string, received: string | null) => received !== null && Date.parse(received) - Date.parse(happened) > LATE_MS;
  const reason = t.has(`reasons.${e.reason_code}`) ? t(`reasons.${e.reason_code}`) : e.reason_code;

  return (
    <>
      <PageTitle
        back={{ href: `/flota/${e.machine_id}`, label: e.machines?.name ?? "" }}
        action={
          <>
            {!e.ended_at && <Badge tone="warn">{t("open")}</Badge>}
            {!MAINTENANCE_ONLY && <Badge tone={CONFIRMATION_TONE[e.customer_status]}>{t(`customerStatus.${e.customer_status}`)}</Badge>}
          </>
        }
      >
        {e.machines?.name} · {reason}
      </PageTitle>

      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          <p className="text-base">
            {formatDateTime(e.started_at, m.timezone)} – {e.ended_at ? formatDateTime(e.ended_at, m.timezone) : t("ongoing")} ·{" "}
            {formatDuration((e.ended_at ? Date.parse(e.ended_at) : now) - Date.parse(e.started_at))}
          </p>
          <p>
            {e.contracts ? (
              <Link href={`/contratos/${e.contracts.id}`} className="text-accent hover:underline">
                {e.contracts.customers?.name}
                {e.contracts.reference && ` · ${e.contracts.reference}`}
              </Link>
            ) : (
              !MAINTENANCE_ONLY && <span className="text-muted">{t("noContract")}</span>
            )}
          </p>
          <p className="text-muted">
            {t("reportedBy", { name: name(e.reported_by), source: t(`sources.${e.source}`), date: formatDateTime(e.received_at, m.timezone) })}
            {late(e.started_at, e.received_at) && ` ${t("late")}`}
          </p>
          {e.ended_at && (
            <p className="text-muted">
              {t("endedBy", { name: name(e.ended_by), date: formatDateTime(e.ended_received_at ?? e.ended_at, m.timezone) })}
              {late(e.ended_at, e.ended_received_at) && ` ${t("late")}`}
            </p>
          )}
          {e.notes && <p className="pt-1">{e.notes}</p>}
        </Card>

        {photo && (
          <section>
            <SectionTitle>{t("photo")}</SectionTitle>
            <a href={photo} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from private storage */}
              <img src={photo} alt={t("photoAlt", { machine: e.machines?.name ?? "" })} className="max-h-96 rounded-xl border border-border" />
            </a>
          </section>
        )}

        {e.contracts && (
          <section>
            <SectionTitle>{t("whatsapp")}</SectionTitle>
            <Card className="space-y-3">
              {e.customer_replied_at && (
                <p className="text-sm font-medium">{t("customerReplied", { date: formatDateTime(e.customer_replied_at, m.timezone) })}</p>
              )}
              {e.customer_note && (
                <div className="space-y-1">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted">{t("customerNote")}</p>
                  <p className="whitespace-pre-line rounded-xl border-l-4 border-bad bg-bad-soft px-3.5 py-2.5 text-sm">{e.customer_note}</p>
                </div>
              )}
              {messages?.length ? (
                <MessageList messages={messages as MessageSummary[]} timezone={m.timezone} appUrl={appUrl} />
              ) : (
                <p className="text-sm text-muted">{e.contracts.customers?.phone_whatsapp ? t("whatsappEmpty") : t("whatsappNoPhone")}</p>
              )}
            </Card>
          </section>
        )}

        {!e.ended_at && (
          <Card className="space-y-2">
            <SectionTitle>{t("close")}</SectionTitle>
            <ActionButton action={closeDowntime.bind(null, e.id)} label={t("close")} variant="primary">
              <Field label={t("closeAt")} name="at" type="datetime-local" required max={nowInput} defaultValue={nowInput} />
            </ActionButton>
          </Card>
        )}

        <section>
          <SectionTitle>{t("edit")}</SectionTitle>
          <Card className="space-y-3">
            {!MAINTENANCE_ONLY && e.customer_status !== "pending" && <Notice tone="info">{t("resetNote")}</Notice>}
            <DowntimeForm
              action={updateDowntime.bind(null, e.id)}
              canConfirm={!MAINTENANCE_ONLY && m.role === "owner"}
              submitLabel={tc("save")}
              maxAt={nowInput}
              values={{
                startedAt: isoToLocalInput(e.started_at, m.timezone),
                endedAt: e.ended_at ? isoToLocalInput(e.ended_at, m.timezone) : "",
                reason: e.reason_code,
                notes: e.notes ?? "",
                customerStatus: e.customer_status,
              }}
            />
            {!MAINTENANCE_ONLY && m.role !== "owner" && <p className="text-xs text-muted">{t("ownerOnlyConfirmation")}</p>}
          </Card>
        </section>

        {history && history.length > 0 && (
          <section>
            <SectionTitle>{t("history")}</SectionTitle>
            <ul className="divide-y divide-border text-sm">
              {history.map((h) => (
                <li key={h.id} className="py-2">
                  <span className="text-muted">{formatDateTime(h.at, m.timezone)}</span> · {actorName(h.actor)} ·{" "}
                  {h.action === "update"
                    ? t("changed", {
                        fields: Object.keys((h.diff ?? {}) as object)
                          .map((k) => (t.has(`fields.${k}`) ? t(`fields.${k}`) : k))
                          .join(", "),
                      })
                    : t(`actions.${h.action}`)}
                </li>
              ))}
            </ul>
          </section>
        )}

        {m.role === "owner" && (
          <ActionButton action={deleteDowntime.bind(null, e.id, e.machine_id)} label={t("delete")} variant="danger" confirm={tc("confirmDelete")} />
        )}
      </div>
    </>
  );
}
