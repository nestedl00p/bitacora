"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, Card, ErrorText, Field } from "@/components/ui";
import { signIn, signUp } from "./actions";

/** `next` is the page a signed-out visitor asked for; signing in goes back to it. */
export function LoginForm({ mode, next }: { mode: "signin" | "signup"; next?: string }) {
  const t = useTranslations("auth");
  const [state, action, pending] = useActionState(mode === "signin" ? signIn : signUp, {});
  return (
    <Card className="p-5">
      <form action={action} className="space-y-4">
        {next && <input type="hidden" name="next" value={next} />}
        <h1 className="text-xl font-bold tracking-tight">{mode === "signin" ? t("signInTitle") : t("signUpTitle")}</h1>
        <Field label={t("email")} name="email" type="email" autoComplete="email" required />
        <Field
          label={t("password")}
          name="password"
          type="password"
          minLength={8}
          autoComplete={mode === "signin" ? "current-password" : "new-password"}
          required
        />
        <ErrorText>{state.error}</ErrorText>
        {mode === "signup" && (
          <p className="text-sm text-muted">
            {t.rich("privacyNotice", {
              link: (chunks) => (
                <Link href="/privacidad" className="font-semibold text-accent hover:underline">
                  {chunks}
                </Link>
              ),
            })}
          </p>
        )}
        <Button type="submit" disabled={pending}>
          {mode === "signin" ? t("signIn") : t("signUp")}
        </Button>
        <Link href={mode === "signin" ? "/login?mode=signup" : "/login"} className="block min-h-10 py-2 text-center text-sm font-semibold text-accent hover:underline">
          {mode === "signin" ? t("toSignUp") : t("toSignIn")}
        </Link>
      </form>
    </Card>
  );
}
