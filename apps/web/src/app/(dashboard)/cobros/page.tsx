import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";

export const metadata: Metadata = { title: "Cobros" };

export default async function BillingPage() {
  await requireMembership();
  const t = await getTranslations("billing");
  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <div className="rounded-2xl border-2 border-dashed border-border p-8 text-center text-muted">{t("comingSoon")}</div>
    </>
  );
}
