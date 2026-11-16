import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { Badge, Card, PageTitle, SectionTitle, type Tone } from "@/components/ui";
import { asFeedbackKind, asFeedbackStatus, type FeedbackStatus } from "@/lib/feedback";
import { formatDateTime } from "@/lib/format";
import { requireMembership, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { FeedbackForm } from "./feedback-form";

export const metadata: Metadata = { title: "Comentarios" };

const STATUS_TONE: Record<FeedbackStatus, Tone> = { new: "neutral", seen: "info", done: "good" };

/**
 * Feedback on the phone app while it's being tested. The app links here with what it knows
 * (?version=1.0.3&pantalla=Lectura&dispositivo=Pixel 8); opened by hand, the phone is taken
 * from the browser. Below the form, what this person already sent and what the team answered.
 */
export default async function FeedbackPage({
  searchParams,
}: {
  searchParams: Promise<{ version?: string; pantalla?: string; dispositivo?: string }>;
}) {
  const [m, user, q, h] = await Promise.all([requireMembership(), requireUser(), searchParams, headers()]);
  const t = await getTranslations("feedback");
  const supabase = await createClient();
  const { data: mine } = await supabase
    .from("app_feedback")
    .select("id, kind, message, screen, status, reply, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false })
    .limit(30);

  return (
    <>
      <PageTitle back={{ href: "/ajustes", label: t("back") }}>{t("title")}</PageTitle>
      <div className="space-y-4">
        <Card className="space-y-3">
          <p className="text-sm text-muted">{t("intro")}</p>
          <FeedbackForm screen={q.pantalla} appVersion={q.version} device={q.dispositivo ?? h.get("user-agent") ?? undefined} />
        </Card>

        {!!mine?.length && (
          <Card>
            <SectionTitle>{t("yours")}</SectionTitle>
            <ul className="divide-y divide-border">
              {mine.map((f) => {
                const status = asFeedbackStatus(f.status);
                return (
                  <li key={f.id} className="space-y-1.5 py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="min-w-0 truncate text-xs font-medium text-muted">
                        {t(`kinds.${asFeedbackKind(f.kind)}`)} · {formatDateTime(f.created_at, m.timezone)}
                        {f.screen ? ` · ${f.screen}` : ""}
                      </p>
                      <Badge tone={STATUS_TONE[status]}>{t(`statuses.${status}`)}</Badge>
                    </div>
                    <p className="whitespace-pre-wrap break-words text-sm">{f.message}</p>
                    {f.reply && (
                      <div className="rounded-xl border-l-4 border-info bg-info-soft px-3.5 py-2.5 text-sm">
                        <p className="text-xs font-bold uppercase tracking-wider text-info">{t("reply")}</p>
                        <p className="whitespace-pre-wrap break-words">{f.reply}</p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
      </div>
    </>
  );
}
