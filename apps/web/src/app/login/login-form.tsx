"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, Card, ErrorText, Field } from "@/components/ui";
import { signIn, signUp } from "./actions";

export function LoginForm({ mode }: { mode: "signin" | "signup" }) {
  const t = useTranslations("auth");
  const [state, action, pending] = useActionState(mode === "signin" ? signIn : signUp, {});
  return (
    <Card>
      <form action={action} className="space-y-4">
        <h1 className="text-lg font-semibold">{mode === "signin" ? t("signInTitle") : t("signUpTitle")}</h1>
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
        <Button type="submit" disabled={pending}>
          {mode === "signin" ? t("signIn") : t("signUp")}
        </Button>
        <Link href={mode === "signin" ? "/login?mode=signup" : "/login"} className="block text-center text-sm text-accent">
          {mode === "signin" ? t("toSignUp") : t("toSignIn")}
        </Link>
      </form>
    </Card>
  );
}
