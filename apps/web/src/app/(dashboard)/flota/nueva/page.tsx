import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { MachineForm } from "../machine-form";

export const metadata: Metadata = { title: "Nueva máquina" };

export default async function NewMachinePage() {
  const m = await requireMembership();
  const t = await getTranslations("fleet");
  const supabase = await createClient();
  const { data: categories } = await supabase.from("machine_categories").select("id, name").eq("org_id", m.orgId).order("name");
  return (
    <>
      <PageTitle back={{ href: "/flota", label: t("title") }}>{t("new")}</PageTitle>
      <MachineForm categories={categories ?? []} />
    </>
  );
}
