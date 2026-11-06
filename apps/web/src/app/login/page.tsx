import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Brand, ErrorText } from "@/components/ui";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Iniciar sesión" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ mode?: string; error?: string }> }) {
  const { mode, error } = await searchParams;
  const t = await getTranslations("app");
  const ta = await getTranslations("auth");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-4 py-10">
      <Brand size="lg" tagline={t("tagline")} />
      {/* An invitation or reset link that was used or expired (/auth/confirm). */}
      <ErrorText>{error === "link" ? ta("linkExpired") : null}</ErrorText>
      <LoginForm mode={mode === "signup" ? "signup" : "signin"} />
    </main>
  );
}
