import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { MESSAGE_COLUMNS, MessageList, type MessageSummary } from "@/components/message-list";
import { Badge, Card, Field, PageTitle, SectionTitle } from "@/components/ui";
import { appOrigin } from "@/lib/origin";
import { formatPhone } from "@/lib/phone";
import { requireMembership, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { senderMode } from "@/lib/whatsapp/sender";
import { META_TEMPLATES } from "@/lib/whatsapp/templates";
import { removePhone, setPhone, setWhatsApp } from "./actions";

export const metadata: Metadata = { title: "WhatsApp" };

export default async function WhatsAppPage() {
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  const t = await getTranslations("whatsapp");
  const ts = await getTranslations("settings");
  const tc = await getTranslations("common");
  const supabase = await createClient();

  const [{ data: org }, { data: owners }, { data: messages }, appUrl] = await Promise.all([
    supabase.from("orgs").select("whatsapp_enabled").eq("id", m.orgId).single(),
    supabase.from("org_members").select("user_id, display_name, phone_whatsapp").eq("org_id", m.orgId).eq("role", "owner").order("created_at"),
    supabase.from("notifications").select(MESSAGE_COLUMNS).eq("org_id", m.orgId).order("created_at", { ascending: false }).limit(30),
    appOrigin(),
  ]);
  const on = !!org?.whatsapp_enabled;

  return (
    <>
      <PageTitle back={{ href: "/ajustes", label: ts("title") }}>{t("title")}</PageTitle>
      <div className="space-y-4">
        <p className="text-sm text-muted">{t("intro")}</p>

        <Card className="space-y-2">
          <SectionTitle action={<Badge tone={on ? "good" : "neutral"}>{on ? t("enabled") : t("disabled")}</Badge>}>{t("status")}</SectionTitle>
          <p className="text-sm">{t(`mode.${senderMode()}`)}</p>
          {m.role === "owner" && (
            <>
              {!on && <p className="text-xs text-muted">{t("enableHint")}</p>}
              <ActionButton action={setWhatsApp.bind(null, !on)} label={on ? t("disable") : t("enable")} variant={on ? "secondary" : "primary"} />
            </>
          )}
        </Card>

        <Card>
          <SectionTitle>{t("owners")}</SectionTitle>
          <p className="mb-2 text-sm text-muted">{t("ownersHint")}</p>
          <ul className="divide-y divide-border">
            {owners?.map((o) => {
              const self = o.user_id === user.id;
              return (
                <li key={o.user_id} className="space-y-1 py-3">
                  <p className="font-semibold">
                    {o.display_name ?? "—"} {self && <span className="text-sm font-normal text-muted">{ts("you")}</span>}
                  </p>
                  <p className="text-sm text-muted">{o.phone_whatsapp ? formatPhone(o.phone_whatsapp) : t("noPhone")}</p>
                  {(self || m.role === "owner") && (
                    <details className="group">
                      <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1 text-sm font-semibold text-accent hover:underline [&::-webkit-details-marker]:hidden">
                        {o.phone_whatsapp ? t("changePhone") : t("setPhone")}
                        <span aria-hidden className="transition-transform group-open:rotate-180">
                          ▾
                        </span>
                      </summary>
                      <div className="mt-2 flex flex-wrap items-start gap-3">
                        <ActionButton action={setPhone.bind(null, o.user_id)} label={tc("save")} variant="primary">
                          <Field label={t("phoneLabel")} name="phone" type="tel" inputMode="tel" autoComplete="tel" required hint={t("phoneHint")} />
                        </ActionButton>
                        {o.phone_whatsapp && <ActionButton action={removePhone.bind(null, o.user_id)} label={t("removePhone")} variant="danger" />}
                      </div>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>

        <Card>
          <SectionTitle>{t("recent")}</SectionTitle>
          {messages?.length ? (
            <MessageList messages={messages as MessageSummary[]} timezone={m.timezone} appUrl={appUrl} />
          ) : (
            <p className="text-sm text-muted">{t("recentEmpty")}</p>
          )}
        </Card>

        <Card>
          <SectionTitle>{t("templates")}</SectionTitle>
          <p className="mb-2 text-sm text-muted">{t("templatesHint")}</p>
          <ul className="divide-y divide-border">
            {Object.values(META_TEMPLATES).map((tpl) => (
              <li key={tpl.name} className="space-y-1 py-3 text-sm">
                <p className="font-mono text-xs font-semibold">{tpl.name}</p>
                <p>{tpl.body}</p>
                {"buttons" in tpl && <p className="text-xs text-muted">{t("buttons", { buttons: tpl.buttons.join(" · ") })}</p>}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
