"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, ErrorText, Field } from "@/components/ui";

type State = { error?: string; ok?: boolean; created?: number; skipped?: number };

/** Creates the month's drafts and says how many were made and skipped. */
export function MonthRunsForm({ action, defaultMonth }: { action: (state: State, form: FormData) => Promise<State>; defaultMonth: string }) {
  const t = useTranslations("billing.month");
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <p className="text-sm text-muted">{t("hint")}</p>
      <Field label={t("month")} name="mes" type="month" required defaultValue={defaultMonth} />
      <ErrorText>{state.error}</ErrorText>
      {state.ok && (
        <p role="status" className="text-sm font-medium">
          {t("result", { created: state.created ?? 0, skipped: state.skipped ?? 0 })}
        </p>
      )}
      <Button type="submit" small disabled={pending}>
        {t("submit")}
      </Button>
    </form>
  );
}
