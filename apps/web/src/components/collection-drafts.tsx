import { money } from "@bitacora/billing";
import { getTranslations } from "next-intl/server";
import { resolveDraft } from "@/app/(dashboard)/atencion/actions";
import { prepareReminders } from "@/app/(dashboard)/cobros/actions";
import { ActionButton } from "./action-button";
import { Badge, Card, SectionTitle } from "./ui";
import { formatPhone, waLink } from "@/lib/phone";

export interface CollectionDraft {
  id: string;
  payload: unknown;
}

/** Collections on Cobros: draft reminders the owner sends from their own WhatsApp. */
export async function CollectionDrafts({ drafts }: { drafts: CollectionDraft[] }) {
  const t = await getTranslations("agents.collections");
  const ta = await getTranslations("agents");
  return (
    <section className="mb-5 space-y-2">
      <SectionTitle action={<ActionButton action={prepareReminders} label={t("prepare")} pendingLabel={t("working")} />}>{t("title")}</SectionTitle>
      <ul className="space-y-2">
        {drafts.map((d) => {
          const p = d.payload as { customer: string; phone: string | null; body: string; total_cents: number; payment_plan?: unknown; plan_dropped?: string };
          return (
            <li key={d.id}>
              <Card className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">{p.customer}</p>
                  <Badge tone="bad">{money(p.total_cents)}</Badge>
                </div>
                <p className="whitespace-pre-wrap rounded-xl bg-neutral-soft px-3.5 py-2.5 text-sm">{p.body}</p>
                {!!p.payment_plan && <p className="text-xs font-semibold text-info">{t("plan")}</p>}
                {p.plan_dropped && <p className="text-xs text-muted">{t("planDropped", { why: p.plan_dropped })}</p>}
                <div className="flex flex-wrap items-start gap-2">
                  {p.phone ? (
                    <a
                      href={waLink(p.phone, p.body)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground hover:bg-accent-hover"
                    >
                      {t("send")} · {formatPhone(p.phone)}
                    </a>
                  ) : (
                    <p className="text-sm text-muted">{t("noPhone")}</p>
                  )}
                  <ActionButton action={resolveDraft.bind(null, d.id, "applied")} label={t("sent")} />
                  <ActionButton action={resolveDraft.bind(null, d.id, "dismissed")} label={ta("dismiss")} />
                </div>
              </Card>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
