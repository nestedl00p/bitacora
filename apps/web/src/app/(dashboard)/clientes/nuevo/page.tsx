import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { CustomerForm } from "../customer-form";

export const metadata: Metadata = { title: "Nuevo cliente" };

export default async function NewCustomerPage() {
  await requireMembership();
  const t = await getTranslations("customers");
  return (
    <>
      <PageTitle back={{ href: "/clientes", label: t("title") }}>{t("new")}</PageTitle>
      <CustomerForm />
    </>
  );
}
