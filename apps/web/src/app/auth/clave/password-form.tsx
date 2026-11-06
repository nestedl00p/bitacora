"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, Card, ErrorText, Field } from "@/components/ui";
import { setPassword } from "./actions";

export function PasswordForm({ email }: { email: string | null }) {
  const t = useTranslations("auth");
  const [state, action, pending] = useActionState(setPassword, {});
  return (
    <Card className="p-5">
      <form action={action} className="space-y-4">
        <h1 className="text-xl font-bold tracking-tight">{t("setPasswordTitle")}</h1>
        <p className="text-sm text-muted">
          {email && <span className="font-semibold text-foreground">{email} · </span>}
          {t("setPasswordIntro")}
        </p>
        <Field label={t("password")} name="password" type="password" minLength={8} autoComplete="new-password" required />
        <ErrorText>{state.error}</ErrorText>
        <Button type="submit" disabled={pending}>
          {t("setPassword")}
        </Button>
      </form>
    </Card>
  );
}
