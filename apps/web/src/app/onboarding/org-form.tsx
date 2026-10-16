"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, Card, ErrorText, Field } from "@/components/ui";
import { createOrg } from "./actions";

export function OrgForm() {
  const t = useTranslations("onboarding");
  const [state, action, pending] = useActionState(createOrg, {});
  return (
    <Card>
      <form action={action} className="space-y-4">
        <Field label={t("orgName")} name="orgName" required maxLength={120} autoComplete="organization" />
        <Field label={t("yourName")} name="displayName" maxLength={80} autoComplete="name" />
        <ErrorText>{state.error}</ErrorText>
        <Button type="submit" disabled={pending}>
          {t("submit")}
        </Button>
      </form>
    </Card>
  );
}
