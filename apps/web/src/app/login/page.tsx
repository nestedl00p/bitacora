import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Brand, ErrorText } from "@/components/ui";
import { safeNext } from "@/lib/safe-next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Iniciar sesión" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ mode?: string; error?: string; next?: string }> }) {
  const { mode, error, next } = await searchParams;
  const t = await getTranslations("app");
  const ta = await getTranslations("auth");
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-4 py-10">
      <Link href="/" className="self-start rounded-2xl">
        <Brand size="lg" tagline={t("tagline")} />
      </Link>
      {/* An invitation or reset link that was used or expired (/auth/confirm). */}
      <ErrorText>{error === "link" ? ta("linkExpired") : null}</ErrorText>
      <LoginForm mode={mode === "signup" ? "signup" : "signin"} next={safeNext(next) ?? undefined} />
      <Link href="/privacidad" className="-mt-4 inline-flex min-h-10 items-center self-center rounded-lg px-2 text-sm font-medium text-muted hover:text-foreground">
        {ta("privacy")}
      </Link>
    </main>
  );
}
