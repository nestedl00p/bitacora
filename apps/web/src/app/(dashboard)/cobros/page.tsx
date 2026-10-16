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
      <p className="text-muted">{t("comingSoon")}</p>
    </>
  );
}
