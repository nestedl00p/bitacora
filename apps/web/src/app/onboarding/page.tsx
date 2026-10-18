import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Brand } from "@/components/ui";
import { requireUser } from "@/lib/session";
import { OrgForm } from "./org-form";

export const metadata: Metadata = { title: "Tu empresa" };

export default async function OnboardingPage() {
  await requireUser();
  const t = await getTranslations("onboarding");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-5 px-4 py-10">
      <Brand size="sm" />
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t("title")}</h1>
        <p className="mt-1 text-sm text-muted">{t("intro")}</p>
      </div>
      <OrgForm />
    </main>
  );
}
