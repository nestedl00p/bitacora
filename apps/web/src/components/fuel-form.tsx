"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { Button, ErrorText, Field, TextArea } from "./ui";

type Action = (state: { error?: string; ok?: boolean }, form: FormData) => Promise<{ error?: string; ok?: boolean }>;

export function FuelForm({
  action,
  submitLabel,
  maxAt,
  values,
}: {
  action: Action;
  submitLabel: string;
  maxAt: string;
  values?: { filledAt?: string; liters?: string; hourMeter?: string; cost?: string; notes?: string };
}) {
  const t = useTranslations("fuel");
  const tc = useTranslations("common");
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("liters")} name="liters" inputMode="decimal" required defaultValue={values?.liters} />
        <Field label={t("filledAt")} name="filledAt" type="datetime-local" required max={maxAt} defaultValue={values?.filledAt} />
        <Field label={tc("optional", { label: t("hourMeter") })} name="hourMeter" inputMode="decimal" defaultValue={values?.hourMeter} hint={t("hourMeterHint")} />
        <Field label={tc("optional", { label: t("cost") })} name="cost" inputMode="decimal" defaultValue={values?.cost} hint={t("costHint")} />
      </div>
      <TextArea label={tc("optional", { label: t("notes") })} name="notes" maxLength={1000} defaultValue={values?.notes} />
      <ErrorText>{state.error}</ErrorText>
      {state.ok && <p className="text-sm text-muted">{tc("saved")}</p>}
      <Button type="submit" small disabled={pending}>
        {pending ? tc("saving") : submitLabel}
      </Button>
    </form>
  );
}
