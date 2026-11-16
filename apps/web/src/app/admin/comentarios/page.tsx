import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Badge, Brand, Card, PageTitle, Select, TextArea, type Tone } from "@/components/ui";
import { isAdmin } from "@/lib/admin";
import { asFeedbackKind, asFeedbackStatus, FEEDBACK_STATUSES, type FeedbackKind, type FeedbackStatus } from "@/lib/feedback";
import { formatDateTime } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { answerFeedback } from "./actions";

export const metadata: Metadata = { title: "Comentarios de la app" };

// The platform's inbox of feedback on the phone app, from every org. Only the emails in
// ADMIN_EMAILS see it; it reads and answers with the service role.

const KIND_TONE: Record<FeedbackKind, Tone> = { bug: "bad", idea: "info", other: "neutral" };
const TIMEZONE = "America/El_Salvador";
const PAGE = 100;

export default async function AdminFeedbackPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const user = await requireUser();
  if (!isAdmin(user.email)) notFound();
  const t = await getTranslations("feedback");
  const { estado } = await searchParams;
  const filter: FeedbackStatus | "all" = estado === "all" ? "all" : estado ? asFeedbackStatus(estado) : "new";

  const db = createAdminClient();
  let query = db
    .from("app_feedback")
    .select("id, org_id, user_id, kind, message, screen, app_version, device, status, reply, created_at, orgs(name)")
    .order("created_at", { ascending: false })
    .limit(PAGE);
  if (filter !== "all") query = query.eq("status", filter);
  const [{ data: rows }, ...counts] = await Promise.all([
    query,
    ...FEEDBACK_STATUSES.map((s) => db.from("app_feedback").select("id", { count: "exact", head: true }).eq("status", s)),
  ]);
  const count = Object.fromEntries(FEEDBACK_STATUSES.map((s, i) => [s, counts[i]?.count ?? 0])) as Record<FeedbackStatus, number>;

  // Who sent each one: their name in the org, and their email to write back.
  const senders = [...new Set((rows ?? []).map((r) => r.user_id).filter((id): id is string => !!id))];
  const [{ data: members }, emails] = await Promise.all([
    senders.length ? db.from("org_members").select("org_id, user_id, display_name").in("user_id", senders) : Promise.resolve({ data: [] }),
    Promise.all(senders.map(async (id) => [id, (await db.auth.admin.getUserById(id)).data.user?.email ?? null] as const)),
  ]);
  const email = new Map(emails);
  const name = (orgId: string, userId: string | null) =>
    members?.find((mb) => mb.org_id === orgId && mb.user_id === userId)?.display_name ?? null;

  const tabs = [...FEEDBACK_STATUSES, "all"] as const;
  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-6">
      <Brand size="sm" />
      <PageTitle>{t("admin.title")}</PageTitle>
      <nav className="flex flex-wrap gap-1.5" aria-label={t("admin.status")}>
        {tabs.map((tab) => (
          <Link
            key={tab}
            href={`/admin/comentarios?estado=${tab}`}
            aria-current={tab === filter ? "page" : undefined}
            className={`inline-flex min-h-10 items-center rounded-full border-2 px-3.5 text-sm font-semibold ${
              tab === filter ? "border-foreground bg-foreground text-background" : "border-border bg-surface text-muted hover:text-foreground"
            }`}
          >
            {tab === "all" ? t("admin.all") : `${t(`statuses.${tab}`)} (${count[tab]})`}
          </Link>
        ))}
      </nav>

      {!rows?.length && <p className="py-8 text-center text-sm text-muted">{t("admin.empty")}</p>}
      {rows?.length === PAGE && <p className="text-sm text-muted">{t("admin.capped", { count: PAGE })}</p>}

      <ul className="space-y-3">
        {rows?.map((f) => {
          const kind = asFeedbackKind(f.kind);
          const who = [name(f.org_id, f.user_id), f.user_id ? email.get(f.user_id) : null].filter(Boolean).join(" · ");
          return (
            <li key={f.id}>
              <Card className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{f.orgs?.name}</p>
                    <p className="break-words text-sm text-muted">
                      {who || t("admin.unknownSender")} · {formatDateTime(f.created_at, TIMEZONE)}
                    </p>
                  </div>
                  <Badge tone={KIND_TONE[kind]}>{t(`kinds.${kind}`)}</Badge>
                </div>
                <p className="whitespace-pre-wrap break-words">{f.message}</p>
                {(f.screen || f.app_version || f.device) && (
                  <dl className="space-y-0.5 text-xs text-muted">
                    {f.screen && (
                      <div>
                        <dt className="inline font-semibold">{t("admin.screen")}: </dt>
                        <dd className="inline">{f.screen}</dd>
                      </div>
                    )}
                    {f.app_version && (
                      <div>
                        <dt className="inline font-semibold">{t("admin.version")}: </dt>
                        <dd className="inline">{f.app_version}</dd>
                      </div>
                    )}
                    {f.device && (
                      <div>
                        <dt className="inline font-semibold">{t("admin.device")}: </dt>
                        <dd className="inline break-words">{f.device}</dd>
                      </div>
                    )}
                  </dl>
                )}
                <ActionForm action={answerFeedback.bind(null, f.id)} submitLabel={t("admin.save")} variant="secondary">
                  <Select label={t("admin.status")} name="status" defaultValue={asFeedbackStatus(f.status)}>
                    {FEEDBACK_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {t(`statuses.${s}`)}
                      </option>
                    ))}
                  </Select>
                  <TextArea label={t("admin.reply")} hint={t("admin.replyHint")} name="reply" maxLength={2000} defaultValue={f.reply ?? ""} />
                </ActionForm>
              </Card>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
