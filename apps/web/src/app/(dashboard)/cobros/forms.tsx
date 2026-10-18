"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, ErrorText, Field } from "@/components/ui";

type State = { error?: string; ok?: boolean; created?: number };

/** Drafts every unbilled period up to a date and says how many were made. */
export function DueRunsForm({ action, today }: { action: (state: State, form: FormData) => Promise<State>; today: string }) {
  const t = useTranslations("billing.due");
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <p className="text-sm text-muted">{t("hint")}</p>
      <Field label={t("until")} name="hasta" type="date" required defaultValue={today} />
      <ErrorText>{state.error}</ErrorText>
      {state.ok && (
        <p role="status" className="text-sm font-medium">
          {t("result", { created: state.created ?? 0 })}
        </p>
      )}
      <Button type="submit" small disabled={pending}>
        {t("submit")}
      </Button>
    </form>
  );
}
