"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, ErrorText, Field, TextArea } from "./ui";

type Action = (state: { error?: string; ok?: boolean }, form: FormData) => Promise<{ error?: string; ok?: boolean }>;

/** Date, hour meter, cost and notes of a recorded service or repair. */
export function EventEditForm({
  action,
  kind,
  maxAt,
  values,
}: {
  action: Action;
  kind: "service" | "repair";
  maxAt: string;
  values: { performedAt: string; hourMeter: string; cost: string; notes: string };
}) {
  const t = useTranslations("maintenance");
  const tc = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={kind === "repair" ? t("repairedAt") : t("performedAt")} name="performedAt" type="datetime-local" required max={maxAt} defaultValue={values.performedAt} />
        <Field label={t("hourMeter")} name="hourMeter" inputMode="decimal" required defaultValue={values.hourMeter} />
      </div>
      <Field label={t("cost")} name="cost" inputMode="decimal" required defaultValue={values.cost} hint={t("costHint")} />
      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} defaultValue={values.notes} />
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{tc("saved")}</p>}
      <Button type="submit" small disabled={pending}>
        {pending ? tc("saving") : tc("save")}
      </Button>
    </form>
  );
}
