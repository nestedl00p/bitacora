import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Brand } from "@/components/ui";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Iniciar sesión" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await searchParams;
  const t = await getTranslations("app");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-4 py-10">
      <Brand size="lg" tagline={t("tagline")} />
      <LoginForm mode={mode === "signup" ? "signup" : "signin"} />
    </main>
  );
}
