import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Brand } from "@/components/ui";
import { requireUser } from "@/lib/session";
import { PasswordForm } from "./password-form";

export const metadata: Metadata = { title: "Crea tu contraseña" };

export default async function SetPasswordPage() {
  const user = await requireUser();
  const t = await getTranslations("app");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-4 py-10">
      <Brand size="lg" tagline={t("tagline")} />
      <PasswordForm email={user.email} />
    </main>
  );
}
