import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Iniciar sesión" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await searchParams;
  const t = await getTranslations("app");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 px-4 py-10">
      <div>
        <p className="text-2xl font-bold text-accent">{t("name")}</p>
        <p className="text-sm text-muted">{t("tagline")}</p>
      </div>
      <LoginForm mode={mode === "signup" ? "signup" : "signin"} />
    </main>
  );
}
