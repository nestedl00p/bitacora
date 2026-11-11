import { money } from "@bitacora/billing";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/action-form";
import { Card, Field, PageTitle, SectionTitle, Select, TextArea } from "@/components/ui";
import { requireAdmin } from "@/lib/admin";
import { byPrice, TIMEZONES } from "@/lib/backoffice";
import { createAdminClient } from "@/lib/supabase/admin";
import { onboardClient } from "../../actions";

export const metadata: Metadata = { title: "Nuevo cliente" };

export default async function NewClientPage() {
  await requireAdmin();
  const t = await getTranslations("backoffice");
  const { data: plans } = await createAdminClient().from("plans").select("id, name, price_cents, max_machines, max_users");

  return (
    <div className="mx-auto max-w-xl">
      <PageTitle back={{ href: "/admin", label: t("title") }}>{t("onboard.title")}</PageTitle>
      <p className="-mt-3 mb-5 text-sm text-muted">{t("onboard.intro")}</p>
      <Card>
        <ActionForm action={onboardClient} submitLabel={t("onboard.submit")}>
          <SectionTitle>{t("onboard.company")}</SectionTitle>
          <Field label={t("fields.orgName")} name="orgName" required maxLength={120} autoComplete="off" />
          <Select label={t("fields.plan")} name="plan" defaultValue="basico" required>
            {byPrice(plans ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {t("planOption", {
                  name: p.name,
                  price: money(p.price_cents),
                  machines: p.max_machines ?? t("unlimited"),
                  users: p.max_users ?? t("unlimited"),
                })}
              </option>
            ))}
          </Select>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label={t("fields.timezone")} name="timezone" defaultValue={TIMEZONES[0]} required>
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz.replace("America/", "").replaceAll("_", " ")}
                </option>
              ))}
            </Select>
            <Select label={t("fields.fuelUnit")} name="fuelUnit" defaultValue="l" required>
              <option value="l">{t("fuel.l")}</option>
              <option value="gal">{t("fuel.gal")}</option>
            </Select>
          </div>

          <div className="pt-3">
            <SectionTitle>{t("onboard.owner")}</SectionTitle>
          </div>
          <Field label={t("fields.ownerName")} name="ownerName" required maxLength={80} autoComplete="off" />
          <Field label={t("fields.ownerEmail")} name="ownerEmail" type="email" required autoComplete="off" hint={t("onboard.ownerHint")} />
          <Field label={t("fields.contactPhone")} name="contactPhone" type="tel" maxLength={40} autoComplete="off" />

          <div className="pt-3">
            <SectionTitle>{t("onboard.internal")}</SectionTitle>
          </div>
          <TextArea label={t("fields.notes")} name="notes" maxLength={4000} hint={t("notesHint")} />
        </ActionForm>
      </Card>
    </div>
  );
}
