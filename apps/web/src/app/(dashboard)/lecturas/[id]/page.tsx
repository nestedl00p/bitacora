import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { ReadingForm } from "@/components/reading-form";
import { Badge, Card, PageTitle, SectionTitle } from "@/components/ui";
import { formatDateTime, formatHours } from "@/lib/format";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { deleteReading, reviewReading, updateReading } from "../actions";

export const metadata: Metadata = { title: "Lectura" };

export default async function ReadingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("readings");
  const kinds = await getTranslations("qr.readingKinds");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const { data: r } = await supabase
    .from("usage_readings")
    .select("id, machine_id, kind, read_at, hour_meter, flags, photo_path, photo_check, notes, source, reviewed_at, machines(name)")
    .eq("id", id)
    .eq("org_id", m.orgId)
    .maybeSingle();
  if (!r) notFound();

  const photo = r.photo_path ? (await supabase.storage.from("usage-photos").createSignedUrl(r.photo_path, 3600)).data?.signedUrl : null;
  const check = r.photo_check as {
    hourMeter?: number | null;
    confidence?: string;
    warningLights?: string[];
    fuelLevelPct?: number | null;
    notes?: string;
    verification?: string;
  } | null;
  const nowInput = isoToLocalInput(new Date(requestTime()).toISOString(), m.timezone);
  const hours = Number(r.hour_meter);
  const flags = r.flags ?? [];

  return (
    <>
      <PageTitle
        back={{ href: `/flota/${r.machine_id}?seccion=lecturas`, label: r.machines?.name ?? "" }}
        action={
          flags.length > 0 && !r.reviewed_at ? (
            <Badge tone="warn">{t("needsReview")}</Badge>
          ) : r.reviewed_at ? (
            <Badge tone="good">{t("reviewed")}</Badge>
          ) : undefined
        }
      >
        {r.machines?.name} · {formatHours(hours)}
      </PageTitle>

      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          <p className="text-base font-semibold">{kinds(r.kind)}</p>
          <p>{formatDateTime(r.read_at, m.timezone)}</p>
          <p className="text-muted">{t(`sources.${r.source}`)}</p>
          {r.notes && <p className="pt-1">{r.notes}</p>}
          {flags.length > 0 && (
            <ul className="flex flex-wrap gap-1 pt-2">
              {flags.map((f) => (
                <li key={f}>
                  <Badge tone="warn">{t.has(`flag.${f}`) ? t(`flag.${f}`) : f}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {photo && (
          <section>
            <SectionTitle>{t("photo")}</SectionTitle>
            <a href={photo} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from private storage */}
              <img src={photo} alt={t("photoAlt", { machine: r.machines?.name ?? "", hours })} className="max-h-96 rounded-xl border border-border" />
            </a>
            {check?.verification === "unverified" && <p className="mt-2 text-sm text-muted">{t("unverified")}</p>}
            {check?.hourMeter != null && (
              <p className="mt-2 text-sm">{t("photoCheck", { hours: formatHours(check.hourMeter), confidence: check.confidence ?? "" })}</p>
            )}
            {!!check?.warningLights?.length && <p className="text-sm">{t("warningLights", { lights: check.warningLights.join(", ") })}</p>}
            {check?.fuelLevelPct != null && <p className="text-sm">{t("fuel", { pct: Math.round(check.fuelLevelPct) })}</p>}
            {check?.notes && <p className="text-sm text-muted">{check.notes}</p>}
          </section>
        )}

        {m.role === "owner" && flags.length > 0 && !r.reviewed_at && <ActionButton action={reviewReading.bind(null, r.id)} label={t("review")} variant="primary" />}

        <section>
          <SectionTitle>{t("edit")}</SectionTitle>
          <Card>
            <ReadingForm
              action={updateReading.bind(null, r.id)}
              submitLabel={tc("save")}
              maxAt={nowInput}
              values={{
                kind: r.kind,
                hourMeter: String(hours),
                at: isoToLocalInput(r.read_at, m.timezone),
                notes: r.notes ?? "",
              }}
            />
          </Card>
        </section>

        {m.role === "owner" && (
          <ActionButton action={deleteReading.bind(null, r.id, r.machine_id)} label={t("delete")} variant="danger" confirm={tc("confirmDelete")} />
        )}
      </div>
    </>
  );
}
